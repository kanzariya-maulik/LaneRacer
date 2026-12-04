// The stage every session is drawn on: Babylon engine (WebGPU, WebGL2 where the browser has no WebGPU), the scene, the
// camera, the sun and sky, shadows and the post-processing chain, all set from a quality level (quality.js) and a sky
// (themes.js). Coordinates as the physics and the old renderer: (x, height, z) = (game x, height, game y) in world
// units, right-handed (scene.useRightHandedSystem).
import { Engine } from '@babylonjs/core/Engines/engine.js';
import { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine.js';
// Babylon 9 ships each engine feature (render targets, multi-render targets for the geometry buffer, raw and dynamic
// textures, queries...) as a side-effect module: both backends' full sets, so no feature is a silent stub on either
import '@babylonjs/core/Engines/Extensions/index.js';
import '@babylonjs/core/Engines/WebGPU/Extensions/index.js';
import { Scene } from '@babylonjs/core/scene.js';
import { Vector3, Quaternion } from '@babylonjs/core/Maths/math.vector.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { ReflectionProbe } from '@babylonjs/core/Probes/reflectionProbe.js';
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture.js';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.js';
import { SSAO2RenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline.js';
import { SSRRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssrRenderingPipeline.js';
import { TAARenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/taaRenderingPipeline.js';
import { FSR1RenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/fsr1RenderingPipeline.js';
import { Tools } from '@babylonjs/core/Misc/tools.js';
import '@babylonjs/core/Rendering/prePassRendererSceneComponent.js';
import '@babylonjs/core/Rendering/geometryBufferRendererSceneComponent.js';
import '@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent.js';
import { LensFlareSystem } from '@babylonjs/core/LensFlares/lensFlareSystem.js';
import { LensFlare } from '@babylonjs/core/LensFlares/lensFlare.js';
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import '@babylonjs/core/LensFlares/lensFlareSystemSceneComponent.js';
import '@babylonjs/core/Culling/ray.js'; // the flares' occlusion test picks with a ray (Scene.pickWithRay): without it every Ultra day frame threw
import { PointsCloudSystem } from '@babylonjs/core/Particles/pointsCloudSystem.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { SkyMaterial } from '@babylonjs/materials/sky/skyMaterial.js';
import '@babylonjs/materials/sky/sky.fragment.js';
import '@babylonjs/materials/sky/wgsl/sky.fragment.js';
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore.js';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage.js';
import '@babylonjs/core/ShadersWGSL/postprocess.vertex.js';
import '@babylonjs/core/Shaders/bloomMerge.fragment.js';
import '@babylonjs/core/ShadersWGSL/bloomMerge.fragment.js';
import { LEVELS } from '../quality.js';
import { Effect } from '@babylonjs/core/Materials/effect.js';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial.js';
import { daylight, FLOODLIT, floodHex, GRADE_CONTRAST_NIGHT, GRADE_SATURATION } from './lighting.js';
import { PostProcess } from '@babylonjs/core/PostProcesses/postProcess.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { Constants } from '@babylonjs/core/Engines/constants.js';
import { HDRFiltering } from '@babylonjs/core/Materials/Textures/Filtering/hdrFiltering.js';
// The sky light's diffuse part: PBR lights by the environment cube's spherical harmonics, and Babylon 9 only defines
// BaseTexture.sphericalPolynomial in this side-effect module. Without it the getter is a stub returning undefined: no
// diffuse sky light at all, every face turned from the sun went near black by day (LibreCorsa's PMREM gives both parts)
import '@babylonjs/core/Materials/Textures/baseTexture.polynomial.js';
import { SphericalPolynomial } from '@babylonjs/core/Maths/sphericalPolynomial.js';

// Every pass before the output carries scene-linear HDR: 8-bit (Babylon's default for AO, SSR and TAA) banded the darks
// into speckle once the output pass tone maps
const HDR = Constants.TEXTURETYPE_HALF_FLOAT;
const SHADOW_REACH_M = 300; // cascades over the first 300 m of view: crisp on the car and kerbs, still there on far stands
const SKY_SIZE = 0.9;       // the sky box, as a share of the camera's far plane (inside it, outside everything else)
const SKY_RADIANCE = 0.15;  // the Preetham sky's radiance at this scene's exposure: LibreCorsa's SKY_RADIANCE_SCALE (at 0.08 the sky read
                            // darker than the sunlit road, where photos and F1 25 have it twice as bright)


// WebGPU compiles the shaders written in GLSL (the sky, some post passes) with twgsl and glslang, which Babylon fetches from
// its CDN: LAN play has no internet, so from node_modules' own copies (server.js serves /vendor/@babylonjs)
if (typeof window !== 'undefined') Tools.ScriptBaseUrl = '/vendor/@babylonjs/core/assets';

const color3 = (c) => (typeof c === 'number' ? Color3.FromHexString(`#${c.toString(16).padStart(6, '0')}`) : Color3.FromHexString(c));

// The frame's output, as LibreCorsa's (golden-hour-environment.ts, reused with the LibreCorsa team's permission): after
// bloom, three.js's AgX tone mapping at the exposure (ToneMappingEffect AGX, three.js tonemapping_pars_fragment), then
// its DisplayGradeEffect (contrast about mid-grey and saturation about luma, in gamma 2.2), then sRGB for the screen.
// Babylon ships no AgX, so its own tone mapping is off and every material writes scene-linear HDR for this pass.
// GLSL for WebGL, WGSL for WebGPU (stage.buildPost picks)
Effect.ShadersStore.agxGradeFragmentShader = `precision highp float;
varying vec2 vUV; uniform sampler2D textureSampler; uniform float exposure; uniform float uContrast; uniform float uSaturation;
const mat3 LINEAR_REC2020_TO_LINEAR_SRGB = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
const mat3 LINEAR_SRGB_TO_LINEAR_REC2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
const mat3 AgXInsetMatrix = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
const mat3 AgXOutsetMatrix = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
vec3 agxDefaultContrastApprox(vec3 x) {
    vec3 x2 = x * x; vec3 x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 agx(vec3 color) {
    const float AgxMinEv = -12.47393; const float AgxMaxEv = 4.026069;
    color = LINEAR_SRGB_TO_LINEAR_REC2020 * (color * exposure);
    color = AgXInsetMatrix * color;
    color = log2(max(color, 1e-10));
    color = clamp((color - AgxMinEv) / (AgxMaxEv - AgxMinEv), 0.0, 1.0);
    color = AgXOutsetMatrix * agxDefaultContrastApprox(color);
    color = pow(max(vec3(0.0), color), vec3(2.2));
    return clamp(LINEAR_REC2020_TO_LINEAR_SRGB * color, 0.0, 1.0);
}
vec3 srgb(vec3 c) { return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }
void main(void) {
    vec3 hdr = texture2D(textureSampler, vUV).rgb;
    bool bad = hdr.r != hdr.r || hdr.g != hdr.g || hdr.b != hdr.b || max(hdr.r, max(hdr.g, hdr.b)) > 65000.0;
    vec3 safeIn = bad ? vec3(0.0) : agx(hdr);
    vec3 c = pow(safeIn, vec3(1.0 / 2.2));
    c = (c - 0.5) * (1.0 + uContrast) + 0.5;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, 1.0 + uSaturation);
    gl_FragColor = vec4(srgb(pow(clamp(c, 0.0, 1.0), vec3(2.2))), 1.0);
}`;
ShaderStore.ShadersStoreWGSL.agxGradeFragmentShader = `varying vUV: vec2f;
var textureSamplerSampler: sampler;
var textureSampler: texture_2d<f32>;
uniform exposure: f32;
uniform uContrast: f32;
uniform uSaturation: f32;
const LINEAR_REC2020_TO_LINEAR_SRGB = mat3x3f(vec3f(1.6605, -0.1246, -0.0182), vec3f(-0.5876, 1.1329, -0.1006), vec3f(-0.0728, -0.0083, 1.1187));
const LINEAR_SRGB_TO_LINEAR_REC2020 = mat3x3f(vec3f(0.6274, 0.0691, 0.0164), vec3f(0.3293, 0.9195, 0.0880), vec3f(0.0433, 0.0113, 0.8956));
const AgXInsetMatrix = mat3x3f(vec3f(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3f(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3f(0.0482516061458583, 0.101439036467562, 0.811302368396859));
const AgXOutsetMatrix = mat3x3f(vec3f(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3f(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3f(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
fn agxDefaultContrastApprox(x: vec3f) -> vec3f {
    let x2 = x * x; let x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
fn agx(c0: vec3f, exposure: f32) -> vec3f {
    let AgxMinEv = -12.47393; let AgxMaxEv = 4.026069;
    var c = LINEAR_SRGB_TO_LINEAR_REC2020 * (c0 * exposure);
    c = AgXInsetMatrix * c;
    c = log2(max(c, vec3f(1e-10)));
    c = clamp((c - AgxMinEv) / (AgxMaxEv - AgxMinEv), vec3f(0.0), vec3f(1.0));
    c = AgXOutsetMatrix * agxDefaultContrastApprox(c);
    c = pow(max(vec3f(0.0), c), vec3f(2.2));
    return clamp(LINEAR_REC2020_TO_LINEAR_SRGB * c, vec3f(0.0), vec3f(1.0));
}
fn srgb(c: vec3f) -> vec3f {
    return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}
#define CUSTOM_FRAGMENT_DEFINITIONS
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
    let hdr = textureSample(textureSampler, textureSamplerSampler, input.vUV).rgb;
    let bad = any(hdr != hdr) || max(hdr.r, max(hdr.g, hdr.b)) > 65000.0;
    var safeIn = agx(hdr, uniforms.exposure);
    if (bad) { safeIn = vec3f(0.0); }
    var c = pow(safeIn, vec3f(1.0 / 2.2));
    c = (c - 0.5) * (1.0 + uniforms.uContrast) + 0.5;
    let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
    c = mix(vec3f(l), c, 1.0 + uniforms.uSaturation);
    fragmentOutputs.color = vec4f(srgb(pow(clamp(c, vec3f(0.0), vec3f(1.0)), vec3f(2.2))), 1.0);
}`;

// The sun disc as LibreCorsa caps it (configureSkyUniforms: three.js Sky's 760 * min(sunE * Fex, 80), at most
// SUN_DISC_MAX 30): Babylon's sky draws it at sunE * 19000, which bloom smeared into a white haze over the whole frame
for (const [store, from, to] of [
    [ShaderStore.ShadersStore, 'L0+=(sunE*19000.0*Fex)*sundiskTerm;', 'L0+=min((760.0*sundiskTerm)*min(sunE*Fex,vec3(80.0)),vec3(30.0));'],
    [ShaderStore.ShadersStoreWGSL, 'L0=L0+(sunE*19000.0*Fex)*sundiskTerm;', 'L0=L0+min((760.0*sundiskTerm)*min(sunE*Fex,vec3f(80.0)),vec3f(30.0));'],
]) {
    if (!store.skyPixelShader?.includes(from)) throw new Error('stage.js: Babylon sky shader changed, the sun disc cap no longer applies');
    store.skyPixelShader = store.skyPixelShader.replace(from, to);
}

// Bloom merged as LibreCorsa's (postprocessing's BloomEffect, BlendFunction.SCREEN: dst + src - min(dst * src, 1)):
// Babylon adds it, which stacked the glow on what was already bright (the sky round a low sun swelled into a white
// disc, a sunlit car body glowed); screened, bloom only lifts what is darker than it. By day only: a negative
// bloomWeight asks for the screen (buildPost), a positive one keeps Babylon's sum (the night's lamps, the garage)
for (const [store, from, to] of [
    [ShaderStore.ShadersStore, 'gl_FragColor.rgb=gl_FragColor.rgb+(blurred.rgb*bloomWeight);', 'vec3 bloomAdd=blurred.rgb*abs(bloomWeight);gl_FragColor.rgb=gl_FragColor.rgb+bloomAdd-(bloomWeight<0.0?min(gl_FragColor.rgb*bloomAdd,vec3(1.0)):vec3(0.0));'],
    [ShaderStore.ShadersStoreWGSL, 'fragmentOutputs.color=vec4f(fragmentOutputs.color.rgb+(blurred.rgb*uniforms.bloomWeight),fragmentOutputs.color.a);', 'let bloomAdd=blurred.rgb*abs(uniforms.bloomWeight);let screenOff=select(vec3f(0.0),min(fragmentOutputs.color.rgb*bloomAdd,vec3f(1.0)),uniforms.bloomWeight<0.0);fragmentOutputs.color=vec4f(fragmentOutputs.color.rgb+bloomAdd-screenOff,fragmentOutputs.color.a);'],
]) {
    if (!store.bloomMergePixelShader?.includes(from)) throw new Error('stage.js: Babylon bloom merge shader changed, the screen blend no longer applies');
    store.bloomMergePixelShader = store.bloomMergePixelShader.replace(from, to);
}

// The night sky as LibreCorsa's (night-sky.ts, reused with the LibreCorsa team's permission): scene-linear radiance, the
// horizon's town glow fading to the zenith's navy (smoothstep(-0.04, 0.55) of the ray's height). Drawn, and baked as the
// night's environment (Babylon's GradientMaterial took sRGB hexes as light, drew the sky black and left NaN texels in
// the cube)
const NIGHT_SKY_HORIZON = [0.028, 0.038, 0.064], NIGHT_SKY_ZENITH = [0.007, 0.01, 0.024];
Effect.ShadersStore.nightSkyLightVertexShader = `precision highp float;
attribute vec3 position; uniform mat4 worldViewProjection; varying vec3 vDir;
void main(void) { vDir = position; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.nightSkyLightFragmentShader = `precision highp float;
varying vec3 vDir; uniform vec3 zenith; uniform vec3 horizon;
void main(void) {
    gl_FragColor = vec4(mix(horizon, zenith, smoothstep(-0.04, 0.55, normalize(vDir).y)), 1.0);
}`;
// A scene whose materials write scene-linear HDR for outputPass: Babylon's own image processing off as a pass (it
// gamma-encodes and clamps) but on and "applied by a post process" for the materials. The DefaultRenderingPipeline mirrors
// that config's switch into its own pass, so it stops following the config first
// With the prepass on (SSR, Ultra) the pipeline keeps its image processing pass as a plain copy (its own config off, its
// input not linear): each frame the prepass sets applyByPostProcess to "the camera has an image processing pass", and the
// output pass isn't one to it, so without it the materials gamma-encoded in their shaders (Ultra came out washed out)
export function linearPipeline(scene, pipeline) {
    if (pipeline && scene.prePassRenderer && pipeline.imageProcessing) {
        pipeline.imageProcessing.imageProcessingConfiguration = Object.assign(new ImageProcessingConfiguration(), { isEnabled: false });
        pipeline.imageProcessing.fromLinearSpace = false;
        scene.imageProcessingConfiguration.onUpdateParameters.remove(pipeline._imageProcessingConfigurationObserver);
    } else if (pipeline) {
        pipeline.imageProcessingEnabled = false;
        scene.imageProcessingConfiguration.onUpdateParameters.remove(pipeline._imageProcessingConfigurationObserver);
    }
    Object.assign(scene.imageProcessingConfiguration, { isEnabled: true, applyByPostProcess: true, toneMappingEnabled: false, contrastEnabled: false, colorCurvesEnabled: false, vignetteEnabled: false });
}

// The camera's last pass: exposure, AgX and LibreCorsa's display grade (agxGrade above), grade() -> { exposure, contrast,
// saturation } each frame. Made once per camera and kept (a disposed pass released its compiled effect, and the next one,
// handed the same cached effect, never became ready: the loading screen waited on it forever); a pipeline that rebuilds
// attaches its passes at the end, so before each frame it moves back to last
export function outputPass(scene, camera, grade) {
    const engine = scene.getEngine();
    linearPipeline(scene, null);
    const out = new PostProcess('agx grade', 'agxGrade', { uniforms: ['exposure', 'uContrast', 'uSaturation'], size: 1, camera, samplingMode: Texture.BILINEAR_SAMPLINGMODE, engine, shaderLanguage: engine.isWebGPU ? ShaderLanguage.WGSL : ShaderLanguage.GLSL });
    out.onApply = (e) => { const g = grade(); e.setFloat('exposure', g.exposure); e.setFloat('uContrast', g.contrast); e.setFloat('uSaturation', g.saturation); };
    scene.onBeforeRenderObservable.add(() => {
        const pps = camera._postProcesses.filter(Boolean);
        if (pps[pps.length - 1] !== out) { camera.detachPostProcess(out); camera.attachPostProcess(out); }
    });
    return out;
}

const meshesOf = (node) => [...(node.getBoundingInfo ? [node] : []), ...node.getChildMeshes(false)];

export class Stage {
    // WebGPU where the browser has it (unless ?webgl), else WebGL2. Reverse depth: a 6 cm near plane stays precise out
    // to 20 km, so the onboard views draw in the one pass with the rest
    static async create(canvas, { forceWebGL = false } = {}) {
        let engine = null;
        if (!forceWebGL && (await WebGPUEngine.IsSupportedAsync)) {
            try {
                engine = new WebGPUEngine(canvas, { antialias: false, powerPreference: 'high-performance', adaptToDeviceRatio: false });
                await engine.initAsync();
            } catch (e) {
                console.warn('[LanRace] WebGPU failed, using WebGL2', e);
                engine?.dispose();
                engine = null;
            }
        }
        engine ||= new Engine(canvas, false, { powerPreference: 'high-performance', stencil: true }, false);
        engine.useReverseDepthBuffer = true;
        return new Stage(engine);
    }

    constructor(engine) {
        this.engine = engine;
        this.backend = engine.isWebGPU ? 'webgpu' : 'webgl2';
        const scene = (this.scene = new Scene(engine));
        scene.useRightHandedSystem = true;
        scene.skipPointerMovePicking = true; // nothing in the race is picked with the mouse
        scene.clearColor = new Color4(0.61, 0.78, 0.94, 1);
        scene.fogMode = Scene.FOGMODE_LINEAR;
        scene.ambientColor = new Color3(0, 0, 0);
        const camera = (this.camera = new FreeCamera('camera', new Vector3(0, 50, 0), scene));
        camera.minZ = 0.06;
        camera.fov = (60 * Math.PI) / 180;
        camera.fovMode = FreeCamera.FOVMODE_VERTICAL_FIXED;
        camera.inputs.clear(); // the game drives it (game3d.js updateCamera)
        camera.rotationQuaternion = Quaternion.Identity();
        this.hemi = new HemisphericLight('sky light', new Vector3(0, 1, 0), scene);
        this.sun = new DirectionalLight('sun', new Vector3(-0.3, -1, -0.2), scene);
        this.fill = new DirectionalLight('far floodlights', new Vector3(0.3, -1, 0.2), scene); // night: the other bank
        this.fill.intensity = 0;
        // No Babylon image processing: materials write scene-linear HDR and the output pass (agxGrade) maps it. ip.exposure
        // still holds the frame's exposure (the racing line's glow reads it)
        const ip = scene.imageProcessingConfiguration;
        Object.assign(ip, { toneMappingEnabled: false, contrastEnabled: false, colorCurvesEnabled: false, vignetteEnabled: false, applyByPostProcess: true });
        this.grade = { exposure: 1, contrast: 0, saturation: 0 };
        this.skyBox = null;
        this.stars = null;
        this.probe = null;
        this.shadows = null;
        this.pipelines = [];
        this.level = null;
        this.scale = 6;
        this.renderScale = 1;
    }

    // Shadows, fog, draw distance and the post chain for a quality level and the session's sky. Kept between sessions
    // on the same level and light (its shaders already compiled)
    configure(level, sky, scale) {
        const Q = LEVELS[level], key = `${level}|${sky.stars === undefined}|${scale}`;
        this.Q = Q;
        this.scale = scale;
        this.applySky(sky);
        if (this.key === key) return;
        this.key = key;
        this.level = level;
        const { scene, camera, engine } = this;
        camera.maxZ = Q.far;
        this.applyFog();
        engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, Q.dpr));
        this.shadows?.dispose();
        this.shadows = null;
        if (Q.shadows) {
            const sg = (this.shadows = new CascadedShadowGenerator(Q.shadows, this.sun));
            sg.numCascades = Q.cascades;
            sg.shadowMaxZ = SHADOW_REACH_M * scale;
            sg.lambda = 0.85;
            sg.stabilizeCascades = true;
            sg.cascadeBlendPercentage = 0.1; // the old CSM's fade between cascades
            sg.usePercentageCloserFiltering = true;
            sg.filteringQuality = Q.shadows >= 2048 ? CascadedShadowGenerator.QUALITY_HIGH : CascadedShadowGenerator.QUALITY_MEDIUM;
            sg.bias = 0.0008;
            sg.normalBias = 0.01; // no shadow acne on the cars' curved bodywork
            sg.depthClamp = true;
        }
        this.buildPost(Q.effects);
    }

    // Meshes that cast shadows (cars, barriers, stands, trees); every mesh receives them (receiveShadows). A node's meshes
    // below it: the node itself only when it is a mesh (a TransformNode has no bounds for the cascades)
    castShadows(node) {
        if (!this.shadows) return;
        for (const m of meshesOf(node)) this.shadows.addShadowCaster(m, false);
    }
    dropShadows(node) {
        if (!this.shadows) return;
        for (const m of meshesOf(node)) this.shadows.removeShadowCaster(m, false);
    }

    // The world's materials compiled: true when that changed the chain (SSR joined)
    worldBuilt() {
        if (this.worldUp) return false;
        this.worldUp = true;
        if (!this.Q?.effects.includes('ssr')) return false;
        this.buildPost(this.Q.effects);
        return true;
    }

    buildPost(effects) {
        for (const p of this.pipelines) p.dispose();
        this.pipelines = [];
        this.flares?.dispose();
        this.flares = null;
        const { scene, camera } = this, has = (e) => effects.includes(e);
        // TAA and SSR read the geometry; AO first, then reflections, then the frame's own chain
        // With SSR (Ultra) AO waits for the world too and shares SSR's prepass: AO's own geometry buffer, built first and torn
        // down by the rebuild that adds SSR, stayed bound ("Destroyed texture gBuffer_Depth used in a submit"), and beside the
        // prepass SSR's inputs were never made: Ultra drew a blank screen. Without SSR, AO keeps its geometry buffer (on the
        // prepass a material exceeded WebGPU's 16 fragment inputs)
        if (has('ao') && (this.worldUp || !has('ssr'))) {
            const ao = new SSAO2RenderingPipeline('ao', scene, { ssaoRatio: 0.5, blurRatio: 0.5 }, [camera], !has('ssr'), HDR);
            Object.assign(ao, { radius: 0.6 * this.scale, totalStrength: 0.9, samples: 16, maxZ: 250 * this.scale, expensiveBlur: true });
            this.pipelines.push(ao);
        }
        // SSR made before the world's materials (configure runs ahead of the world) left them without its depth binding on
        // WebGPU ("Texture depthSampler not found": Ultra never drew a frame): only once a world is in (worldBuilt)
        if (has('ssr') && this.worldUp) {
            const ssr = new SSRRenderingPipeline('ssr', scene, [camera], false, HDR);
            Object.assign(ssr, { thickness: 0.5 * this.scale, strength: 0.6, reflectionSpecularFalloffExponent: 2, maxDistance: 400 * this.scale, step: 1 * this.scale, enableAutomaticThicknessComputation: true, blurDispersionStrength: 0.02,
                // the frame is scene-linear up to the output pass (its defaults gamma-decode the input and encode the output)
                inputTextureColorIsInGammaSpace: false, generateOutputInGammaSpace: false });
            this.pipelines.push(ssr);
        }
        if (has('taa')) {
            const taa = new TAARenderingPipeline('taa', scene, [camera], HDR);
            taa.samples = 8;
            this.pipelines.push(taa);
        }
        const main = (this.post = new DefaultRenderingPipeline('frame', true, scene, [camera]));
        main.samples = has('msaa') ? 4 : 1;
        main.fxaaEnabled = has('fxaa');
        main.sharpenEnabled = has('sharpen');
        if (main.sharpenEnabled) main.sharpen.edgeAmount = 0.25;
        main.bloomEnabled = has('bloom');
        // LibreCorsa's bloom: luminance over 1.1 (scene-linear, before exposure), at 0.4
        if (main.bloomEnabled) Object.assign(main, { bloomThreshold: 1.1, bloomWeight: this.day ? -0.4 : 0.4, bloomKernel: 64, bloomScale: 0.5 }); // day: screened (the merge patch above)
        // No Babylon image processing pass (it gamma-encodes and clamps): the agx grade pass is the output. Materials write
        // scene-linear light only while the scene's config is on and "applied by a post process", but the pipeline mirrors
        // that switch into its own pass: it stops following the config first
        linearPipeline(scene, main);
        this.pipelines.push(main);
        if (has('fsr1')) this.pipelines.push(new FSR1RenderingPipeline('fsr', scene, [camera]));
        this.output ||= outputPass(scene, camera, () => this.grade);
        this.setRenderScale(this.renderScale);
        if (has('lensflare') && this.day) this.flares = this.lensFlares();
    }

    // The sun's glare: faint ghosts on the line from the sun through the middle of the frame and beyond (day only).
    // Babylon places a flare at centre - (centre - sun) * position: 1 on the sun, 0 mid-frame, below 0 past it. None on
    // the sun itself: the sky draws its glow (a flare there doubled it). Flares blend ONE + ONE, alpha ignored: the
    // disc fades in its colour (an alpha-only fade drew solid discs)
    lensFlares() {
        const sys = new LensFlareSystem('sun glare', this.sunEmitter, this.scene);
        // a soft disc each (WebGPU can't bind a flare without a texture: a null one failed every frame's bind group)
        const disc = new DynamicTexture('flare disc', 64, this.scene, false), g = disc.getContext(), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        grad.addColorStop(0, 'rgb(70,70,70)'); grad.addColorStop(0.5, 'rgb(24,24,24)'); grad.addColorStop(1, 'rgb(0,0,0)');
        g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
        disc.update();
        for (const [size, pos, c] of [[0.08, 0.6, '#ffd08a'], [0.05, 0.3, '#b0d8ff'], [0.12, -0.1, '#ffe0b0']]) new LensFlare(size, pos, color3(c), null, sys).texture = disc;
        return sys;
    }

    // Haze: exponential-squared (LibreCorsa's density by day), at least thick enough that the quality level's draw distance
    // ends in it (no far plane showing)
    applyFog() {
        const { scene } = this;
        scene.fogMode = Scene.FOGMODE_EXP2;
        scene.fogDensity = Math.max(this.fogDensity || 0, this.Q ? 1.5 / this.Q.fog : 0); // 89 % at the draw distance
    }

    // Sky, sun, sky light and their strengths for one session (themes.js SKIES / NIGHTS). By day all of it follows the sun's
    // elevation and the cloud cover through LibreCorsa's curves (lighting.js); at night the floodlights are the sun
    applySky(sky) {
        const { scene } = this, day = sky.stars === undefined, ip = scene.imageProcessingConfiguration;
        this.day = day;
        const top = color3(sky.top), hor = color3(sky.horizon);
        const el = (sky.elevation * Math.PI) / 180, az = (sky.azimuth * Math.PI) / 180;
        const toSun = new Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
        this.toSun = toSun;
        this.sun.direction = toSun.negate();
        let envIntensity;
        if (day) {
            // themes.js clouds: the deck drawn (a clear day has 0.25); the light's cloud cover is what's over that
            const L = daylight(sky.elevation, Math.max(0, ((sky.clouds ?? 0) - 0.25) / 0.75), this.scale);
            this.sun.diffuse = this.sun.specular = L.sunColor;
            this.sun.intensity = L.sunIntensity;
            this.fill.intensity = 0;
            this.hemi.diffuse = L.fillSky;
            this.hemi.groundColor = L.fillGround;
            this.hemi.intensity = L.fillIntensity;
            scene.fogColor = L.fogColor;
            this.fogDensity = L.fogDensity;
            this.grade = { exposure: L.exposure, contrast: L.contrast, saturation: L.saturation };
            envIntensity = L.environmentIntensity;
            this.skyLook = L;
        } else { // floodlit night: LibreCorsa's venue look (lighting.js FLOODLIT); the theme gives the sky and the bearing
            const F = FLOODLIT, ke = (F.keyElevationDeg * Math.PI) / 180, key = new Vector3(Math.cos(ke) * Math.sin(az), Math.sin(ke), Math.cos(ke) * Math.cos(az));
            this.sun.direction = key.negate();
            this.toSun = key; // the shadow camera stands toward the key (follow), not the set sun below the horizon
            this.sun.diffuse = this.sun.specular = floodHex(F.keyColor);
            this.sun.intensity = F.keyIntensity / Math.PI;
            this.fill.intensity = 0;
            // the corridor's even floodlight plus the sky fill, from above and below alike (it is the masts' spill, not a sky)
            this.hemi.diffuse = this.hemi.groundColor = new Color3(...F.corridor);
            this.hemi.intensity = (1 + F.fillIntensity) / Math.PI;
            scene.fogColor = floodHex(F.fogColor);
            this.fogDensity = 0;
            this.grade = { exposure: F.exposure, contrast: GRADE_CONTRAST_NIGHT, saturation: GRADE_SATURATION };
            envIntensity = F.environmentIntensity;
        }
        ip.exposure = this.grade.exposure;
        this.applyFog();
        scene.clearColor = new Color4(scene.fogColor.r, scene.fogColor.g, scene.fogColor.b, 1);
        this.skyBox?.dispose(false, true);
        this.stars?.dispose();
        this.stars = null;
        const far = (this.camera.maxZ || 20000) * SKY_SIZE;
        const box = (this.skyBox = MeshBuilder.CreateBox('sky', { size: far, sideOrientation: 1 }, scene));
        box.infiniteDistance = true;
        box.applyFog = false;
        box.isPickable = false;
        if (day) { // physical sky (Preetham, as LibreCorsa's): scene-linear light at their 0.15 radiance, tone mapped with the frame
            const m = new SkyMaterial('sky', scene), L = this.skyLook;
            Object.assign(m, { backFaceCulling: false, turbidity: L.turbidity, rayleigh: L.rayleigh, mieCoefficient: L.mie, mieDirectionalG: L.mieG, luminance: SKY_RADIANCE, useSunPosition: true, fogEnabled: false, rawHdrOutput: true, cloudiness: (sky.clouds ?? 0) * 0.5 });
            m.sunPosition = toSun.scale(100);
            box.material = m;
        } else { // night: LibreCorsa's night sky, and as many stars as the theme's town glow leaves
            const m = new ShaderMaterial('night sky', scene, { vertex: 'nightSkyLight', fragment: 'nightSkyLight' }, { attributes: ['position'], uniforms: ['worldViewProjection', 'zenith', 'horizon'] });
            m.setColor3('zenith', new Color3(...NIGHT_SKY_ZENITH)); m.setColor3('horizon', new Color3(...NIGHT_SKY_HORIZON));
            m.backFaceCulling = false;
            box.material = m;
            this.stars = this.starField(sky.stars || 0, far * 0.45);
        }
        // The sky lights everything (PBR image-based lighting), baked once into a cube as LibreCorsa's SkyBaker does: the sky
        // itself (its disc capped, so a speck) and below the horizon a dark ground (GROUND_ALBEDO #3a3833, Lambert) in the
        // scene's own key and fill, the fill at least GROUND_SKY_LIGHT 0.6 by day (the sky carried its horizon colour all the
        // way down, which lit undersides from below as brightly as the horizon)
        this.probe?.dispose();
        this.envGround?.dispose(false, true);
        const dayFloor = Math.min(1, Math.max(0.05, (toSun.y + 0.08) / 0.22)), keyUp = Math.max(0, -this.sun.direction.normalizeToNew().y);
        const radiance = this.sun.diffuse.scale(this.sun.intensity * keyUp).add(this.hemi.diffuse.scale(Math.max(this.hemi.intensity, (0.6 * dayFloor) / Math.PI)));
        const ground = (this.envGround = MeshBuilder.CreateDisc('sky light ground', { radius: far * 0.4, tessellation: 48, sideOrientation: 2 }, scene));
        ground.rotation.x = Math.PI / 2;
        ground.position.y = -1.5 * this.scale;
        ground.isVisible = false;
        ground.isPickable = false;
        ground.material = Object.assign(new StandardMaterial('sky light ground', scene), { disableLighting: true, fogEnabled: false, backFaceCulling: false, emissiveColor: Color3.FromHexString('#3a3833').toLinearSpace().multiply(radiance) });
        this.probe = new ReflectionProbe('sky light', 256, scene, true, true);
        this.probe.renderList.push(box, ground);
        this.probe.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
        this.probe.cubeTexture.onBeforeRenderObservable.add(() => { ground.isVisible = true; });
        this.probe.cubeTexture.onAfterRenderObservable.add(() => {
            ground.isVisible = false;
            if (day) this.probe?.cubeTexture.forceSphericalPolynomialsRecompute(); // harmonics from the baked sky, not an empty cube
        });
        // Night keeps the look it was tuned with: no diffuse sky light (zero harmonics), floodlights and the corridor do it
        if (!day) this.probe.cubeTexture.sphericalPolynomial = new SphericalPolynomial();
        // prefiltered by roughness once baked, as three.js's PMREM does for LibreCorsa: unfiltered, rough asphalt mirrored the
        // sky sharp (a blue sheen by day, sparkle off the grain at night)
        const probe = this.probe;
        probe.cubeTexture.onAfterUnbindObservable.addOnce(() => scene.onAfterRenderObservable.addOnce(() => { // (between frames, not inside one)
            if (!this.engine._features?.allowTexturePrefiltering || this.probe !== probe) return;
            new HDRFiltering(this.engine, { hdrScale: 1, quality: Constants.TEXTURE_FILTERING_QUALITY_HIGH }).prefilter(probe.cubeTexture).catch((e) => console.warn('sky light prefilter', e));
        }));
        scene.environmentTexture = this.probe.cubeTexture;
        scene.environmentIntensity = envIntensity;
        this.sunEmitter ||= MeshBuilder.CreateSphere('sun', { diameter: 1 }, scene);
        this.sunEmitter.isVisible = false;
        this.sunEmitter.position = toSun.scale(far * 0.4);
        this.sunEmitter.infiniteDistance = true;
        if (this.Q && this.pipelines.length) this.buildPost(this.Q.effects);
    }

    starField(share, r) {
        const count = Math.round(2000 * share);
        if (!count) return null;
        const pcs = new PointsCloudSystem('stars', 1.6, this.scene);
        let seed = 7;
        const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
        pcs.addPoints(count, (p) => {
            const y = 0.06 + 0.94 * rnd(), a = rnd() * Math.PI * 2, s = Math.sqrt(1 - y * y);
            p.position = new Vector3(Math.cos(a) * s * r, y * r, Math.sin(a) * s * r);
            p.color = new Color4(1, 1, 1, 0.85);
        });
        pcs.buildMeshAsync().then((mesh) => {
            mesh.infiniteDistance = true;
            mesh.applyFog = false;
            const m = new StandardMaterial('stars', this.scene);
            m.disableLighting = true;
            m.emissiveColor = Color3.White();
            m.pointsCloud = true;
            m.pointSize = 1.6;
            mesh.material = m;
        });
        return pcs;
    }

    // Place the shadow cascades and the sun's glare around what the camera looks at
    follow(target) {
        if (this.sun) this.sun.position = target.add(this.toSun.scale(1900 * (this.scale / 6)));
    }

    // Internal render resolution, a share of the screen's (quality.js adaptStep): FSR 1 upscales from it where the level
    // has it, else the canvas itself draws fewer pixels
    setRenderScale(ratio) {
        this.renderScale = ratio;
        const fsr = this.pipelines.find((p) => p instanceof FSR1RenderingPipeline), dpr = Math.min(window.devicePixelRatio || 1, this.Q?.dpr ?? 1);
        if (fsr) fsr.scaleFactor = 1 / ratio;
        this.engine.setHardwareScalingLevel(1 / (fsr ? dpr : dpr * ratio));
    }

    resize() { this.engine.resize(); }

    dispose() {
        for (const p of this.pipelines) p.dispose();
        this.scene.dispose();
        this.engine.dispose();
    }
}

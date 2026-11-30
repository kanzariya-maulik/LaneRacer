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
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration.js';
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
import '@babylonjs/core/LensFlares/lensFlareSystemSceneComponent.js';
import { PointsCloudSystem } from '@babylonjs/core/Particles/pointsCloudSystem.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { SkyMaterial } from '@babylonjs/materials/sky/skyMaterial.js';
import { GradientMaterial } from '@babylonjs/materials/gradient/gradientMaterial.js';
import { LEVELS } from '../quality.js';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial.js';
import { Effect } from '@babylonjs/core/Materials/effect.js';
import { daylight, FLOODLIT, floodHex } from './lighting.js';

const SHADOW_REACH_M = 300; // cascades over the first 300 m of view: crisp on the car and kerbs, still there on far stands
const SKY_SIZE = 0.9;       // the sky box, as a share of the camera's far plane (inside it, outside everything else)
const SKY_RADIANCE = 0.15;  // the Preetham sky's radiance at this scene's exposure: LibreCorsa's SKY_RADIANCE_SCALE (at 0.08 the sky read
                            // darker than the sunlit road, where photos and F1 25 have it twice as bright)

// The environment bake's sky: zenith to horizon above, the ground's colour below (linear colours, unlit)
Effect.ShadersStore.skyLightVertexShader = `precision highp float;
attribute vec3 position; uniform mat4 worldViewProjection; varying vec3 vDir;
void main(void) { vDir = position; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.skyLightFragmentShader = `precision highp float;
varying vec3 vDir; uniform vec3 zenith; uniform vec3 horizon; uniform vec3 ground;
void main(void) {
    float h = normalize(vDir).y;
    vec3 c = h >= 0.0 ? mix(horizon, zenith, pow(h, 0.5)) : mix(horizon, ground, clamp(-h * 8.0, 0.0, 1.0));
    gl_FragColor = vec4(c, 1.0);
}`;
function skyLightMaterial(scene, zenith, horizon, ground) {
    const m = new ShaderMaterial('sky light', scene, { vertex: 'skyLight', fragment: 'skyLight' }, { attributes: ['position'], uniforms: ['worldViewProjection', 'zenith', 'horizon', 'ground'] });
    const lin = (c) => c.toLinearSpace();
    m.setColor3('zenith', lin(zenith)); m.setColor3('horizon', lin(horizon)); m.setColor3('ground', lin(ground));
    m.backFaceCulling = false;
    return m;
}

// WebGPU compiles the shaders written in GLSL (the sky, some post passes) with twgsl and glslang, which Babylon fetches from
// its CDN: LAN play has no internet, so from node_modules' own copies (server.js serves /vendor/@babylonjs)
if (typeof window !== 'undefined') Tools.ScriptBaseUrl = '/vendor/@babylonjs/core/assets';

const color3 = (c) => (typeof c === 'number' ? Color3.FromHexString(`#${c.toString(16).padStart(6, '0')}`) : Color3.FromHexString(c));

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
        // Image processing (tone mapping, exposure, saturation, vignette) on the scene: the pipeline below shares it
        const ip = scene.imageProcessingConfiguration;
        ip.toneMappingEnabled = true;
        // Khronos PBR Neutral: hues kept, highlights rolled off toward white (LibreCorsa runs AgX for the same; Babylon's
        // own neutral mapper is the nearest it ships)
        ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL;
        ip.contrastEnabled = true;
        ip.colorCurvesEnabled = true;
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
        if (has('ao')) {
            const ao = new SSAO2RenderingPipeline('ao', scene, { ssaoRatio: 0.5, blurRatio: 0.5 }, [camera], true);
            Object.assign(ao, { radius: 0.6 * this.scale, totalStrength: 0.9, samples: 16, maxZ: 250 * this.scale, expensiveBlur: true });
            this.pipelines.push(ao);
        }
        // SSR made before the world's materials (configure runs ahead of the world) left them without its depth binding on
        // WebGPU ("Texture depthSampler not found": Ultra never drew a frame): only once a world is in (worldBuilt)
        if (has('ssr') && this.worldUp) {
            const ssr = new SSRRenderingPipeline('ssr', scene, [camera], false);
            Object.assign(ssr, { thickness: 0.5 * this.scale, strength: 0.6, reflectionSpecularFalloffExponent: 2, maxDistance: 400 * this.scale, step: 1 * this.scale, enableAutomaticThicknessComputation: true, blurDispersionStrength: 0.02 });
            this.pipelines.push(ssr);
        }
        if (has('taa')) {
            const taa = new TAARenderingPipeline('taa', scene, [camera]);
            taa.samples = 8;
            this.pipelines.push(taa);
        }
        const main = (this.post = new DefaultRenderingPipeline('frame', true, scene, [camera]));
        main.samples = has('msaa') ? 4 : 1;
        main.fxaaEnabled = has('fxaa');
        main.sharpenEnabled = has('sharpen');
        if (main.sharpenEnabled) main.sharpen.edgeAmount = 0.25;
        main.bloomEnabled = has('bloom');
        if (main.bloomEnabled) Object.assign(main, { bloomThreshold: 0.85, bloomWeight: 0.25, bloomKernel: 64, bloomScale: 0.5 });
        main.imageProcessingEnabled = true;
        main.imageProcessing.vignetteEnabled = has('vignette');
        main.imageProcessing.vignetteWeight = 1.2;
        this.pipelines.push(main);
        if (has('fsr1')) this.pipelines.push(new FSR1RenderingPipeline('fsr', scene, [camera]));
        this.setRenderScale(this.renderScale);
        if (has('lensflare') && this.day) this.flares = this.lensFlares();
    }

    // The sun's glare: a few rings along the line from the sun through the middle of the frame (day only)
    lensFlares() {
        const sys = new LensFlareSystem('sun glare', this.sunEmitter, this.scene);
        for (const [size, pos, c] of [[0.25, 0, '#fff6e0'], [0.08, 0.4, '#ffd08a'], [0.05, 0.7, '#b0d8ff'], [0.12, 1.1, '#ffe0b0']]) new LensFlare(size, pos, color3(c), null, sys);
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
        let envIntensity, envTop = top, envHorizon = hor, envGround;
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
            ip.exposure = L.exposure;
            ip.contrast = L.contrast;
            if (ip.colorCurves) ip.colorCurves.globalSaturation = L.saturation;
            envIntensity = L.environmentIntensity;
            envHorizon = Color3.Lerp(hor, L.fogColor, 0.5); // the haze on the horizon lights the scene too
            envGround = Color3.FromHexString('#3a3833').scale(0.6); // LibreCorsa's stand-in tarmac and grass, in the sky's light
            this.skyLook = L;
        } else { // floodlit night: LibreCorsa's venue look (lighting.js FLOODLIT); the theme gives the sky and the bearing
            const F = FLOODLIT, ke = (F.keyElevationDeg * Math.PI) / 180, key = new Vector3(Math.cos(ke) * Math.sin(az), Math.sin(ke), Math.cos(ke) * Math.cos(az));
            this.sun.direction = key.negate();
            this.sun.diffuse = this.sun.specular = floodHex(F.keyColor);
            this.sun.intensity = F.keyIntensity / Math.PI;
            this.fill.intensity = 0;
            // the corridor's even floodlight plus the sky fill, from above and below alike (it is the masts' spill, not a sky)
            this.hemi.diffuse = this.hemi.groundColor = new Color3(...F.corridor);
            this.hemi.intensity = (1 + F.fillIntensity) / Math.PI;
            scene.fogColor = floodHex(F.fogColor);
            this.fogDensity = 0;
            ip.exposure = F.exposure;
            ip.contrast = 1 + 0.08;
            if (ip.colorCurves) ip.colorCurves.globalSaturation = 0;
            envIntensity = F.environmentIntensity;
            envTop = top; envHorizon = hor; envGround = Color3.FromHexString('#3a3833').scale(0.6); // the night sky lights the paint
        }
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
            Object.assign(m, { backFaceCulling: false, turbidity: L.turbidity, rayleigh: L.rayleigh, mieCoefficient: sky.mie, mieDirectionalG: sky.mieG, luminance: SKY_RADIANCE, useSunPosition: true, fogEnabled: false, rawHdrOutput: true, cloudiness: (sky.clouds ?? 0) * 0.5 });
            m.sunPosition = toSun.scale(100);
            box.material = m;
        } else { // night: the city's glow on the horizon fading to the zenith, and as many stars as that light leaves
            const m = new GradientMaterial('night sky', scene);
            Object.assign(m, { topColor: top, bottomColor: hor, offset: 0, scale: 0.002, smoothness: 1, backFaceCulling: false, fogEnabled: false });
            m.disableLighting = true;
            box.material = m;
            this.stars = this.starField(sky.stars || 0, far * 0.45);
        }
        // The sky lights everything (PBR image-based lighting): baked once into a cube that is the environment. The bake
        // has no sun disc (the sun light adds it; Babylon's sky can't cap the disc's radiance, and uncapped it flooded every
        // surface) and the ground below the horizon, as LibreCorsa's environment bake
        this.probe?.dispose();
        this.envSky?.dispose();
        const env = (this.envSky = skyLightMaterial(scene, envTop, envHorizon, envGround));
        this.probe = new ReflectionProbe('sky light', 256, scene, true, true);
        this.probe.renderList.push(box);
        this.probe.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
        const shown = box.material;
        this.probe.cubeTexture.onBeforeRenderObservable.add(() => { box.material = env; });
        this.probe.cubeTexture.onAfterRenderObservable.add(() => { box.material = shown; });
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

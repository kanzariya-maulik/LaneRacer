// Babylon NodeMaterial graphs written as expressions (the track's materials: anti-tiled photos, the rubbered racing
// line, the surface splat). NodeMaterial is Babylon's own shader graph: it compiles to WGSL on WebGPU and GLSL on
// WebGL2 with no shader compiler to download, and lights, shadows, fog and image-based lighting come with its PBR block.
// A value is a wrapped block output that knows its type (f, v2, v3, v4), so scalar-vector math picks the right block.
import { NodeMaterial } from '@babylonjs/core/Materials/Node/nodeMaterial.js';
import { InputBlock } from '@babylonjs/core/Materials/Node/Blocks/Input/inputBlock.js';
import { TransformBlock } from '@babylonjs/core/Materials/Node/Blocks/transformBlock.js';
import { VertexOutputBlock } from '@babylonjs/core/Materials/Node/Blocks/Vertex/vertexOutputBlock.js';
import { FragmentOutputBlock } from '@babylonjs/core/Materials/Node/Blocks/Fragment/fragmentOutputBlock.js';
import { PerturbNormalBlock } from '@babylonjs/core/Materials/Node/Blocks/Fragment/perturbNormalBlock.js';
import { PBRMetallicRoughnessBlock } from '@babylonjs/core/Materials/Node/Blocks/PBR/pbrMetallicRoughnessBlock.js';
import { ReflectionBlock } from '@babylonjs/core/Materials/Node/Blocks/PBR/reflectionBlock.js';
import { FogBlock } from '@babylonjs/core/Materials/Node/Blocks/Dual/fogBlock.js';
import { TextureBlock } from '@babylonjs/core/Materials/Node/Blocks/Dual/textureBlock.js';
import { ImageSourceBlock } from '@babylonjs/core/Materials/Node/Blocks/Dual/imageSourceBlock.js';
import { AddBlock } from '@babylonjs/core/Materials/Node/Blocks/addBlock.js';
import { SubtractBlock } from '@babylonjs/core/Materials/Node/Blocks/subtractBlock.js';
import { MultiplyBlock } from '@babylonjs/core/Materials/Node/Blocks/multiplyBlock.js';
import { DivideBlock } from '@babylonjs/core/Materials/Node/Blocks/divideBlock.js';
import { ScaleBlock } from '@babylonjs/core/Materials/Node/Blocks/scaleBlock.js';
import { MinBlock } from '@babylonjs/core/Materials/Node/Blocks/minBlock.js';
import { MaxBlock } from '@babylonjs/core/Materials/Node/Blocks/maxBlock.js';
import { LerpBlock } from '@babylonjs/core/Materials/Node/Blocks/lerpBlock.js';
import { StepBlock } from '@babylonjs/core/Materials/Node/Blocks/stepBlock.js';
import { SmoothStepBlock } from '@babylonjs/core/Materials/Node/Blocks/smoothStepBlock.js';
import { DotBlock } from '@babylonjs/core/Materials/Node/Blocks/dotBlock.js';
import { TrigonometryBlock, TrigonometryBlockOperations } from '@babylonjs/core/Materials/Node/Blocks/trigonometryBlock.js';
import { VectorSplitterBlock } from '@babylonjs/core/Materials/Node/Blocks/vectorSplitterBlock.js';
import { VectorMergerBlock } from '@babylonjs/core/Materials/Node/Blocks/vectorMergerBlock.js';
import { SimplexPerlin3DBlock } from '@babylonjs/core/Materials/Node/Blocks/simplexPerlin3DBlock.js';
import { NodeMaterialSystemValues } from '@babylonjs/core/Materials/Node/Enums/nodeMaterialSystemValues.js';
import { NodeMaterialBlockConnectionPointTypes as T } from '@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockConnectionPointTypes.js';
import { NodeMaterialBlockTargets } from '@babylonjs/core/Materials/Node/Enums/nodeMaterialBlockTargets.js';
import { Vector2, Vector3, Vector4 } from '@babylonjs/core/Maths/math.vector.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';

const SIZE = { f: 1, v2: 2, v3: 3, v4: 4 };

class Val {
    constructor(g, point, type) { this.g = g; this.point = point; this.type = type; }
    // arithmetic: a scalar with a vector scales it (add / subtract: the scalar spread over every component)
    add(b) { return this.g.math(AddBlock, this, b); }
    sub(b) { return this.g.math(SubtractBlock, this, b); }
    mul(b) { return this.g.math(MultiplyBlock, this, b); }
    div(b) { return this.g.math(DivideBlock, this, b); }
    min(b) { return this.g.math(MinBlock, this, b); }
    max(b) { return this.g.math(MaxBlock, this, b); }
    clamp(lo, hi) { return this.max(lo).min(hi); }
    dot(b) { const k = this.g.block(DotBlock); this.point.connectTo(k.left); this.g.val(b, this.type).point.connectTo(k.right); return new Val(this.g, k.output, 'f'); }
    trig(op) { const k = this.g.block(TrigonometryBlock); k.operation = op; this.point.connectTo(k.input); return new Val(this.g, k.output, this.type); }
    sin() { return this.trig(TrigonometryBlockOperations.Sin); }
    abs() { return this.trig(TrigonometryBlockOperations.Abs); }
    exp() { return this.trig(TrigonometryBlockOperations.Exp); }
    floor() { return this.trig(TrigonometryBlockOperations.Floor); }
    fract() { return this.trig(TrigonometryBlockOperations.Fract); }
    // components
    part(name, type) {
        const s = (this._split ||= (() => {
            const k = this.g.block(VectorSplitterBlock);
            this.point.connectTo(this.type === 'v4' ? k.xyzw : this.type === 'v3' ? k.xyzIn : k.xyIn);
            return k;
        })());
        return new Val(this.g, s[name], type);
    }
    get x() { return this.part('x', 'f'); }
    get y() { return this.part('y', 'f'); }
    get z() { return this.part('z', 'f'); }
    get xy() { return this.part('xyOut', 'v2'); }
    get xyz() { return this.part('xyzOut', 'v3'); }
}

export class Graph {
    constructor(name, scene) {
        this.scene = scene;
        const nm = (this.nm = new NodeMaterial(name, scene, { emitComments: false }));
        nm.clear();
        this.attrs = {};
        // vertex stage: world position and normal, and the clip-space position
        const position = this.attribute('position', 'v3'), normal = this.attribute('normal', 'v3');
        const world = this.system(NodeMaterialSystemValues.World), viewProj = this.system(NodeMaterialSystemValues.ViewProjection);
        const toWorld = (v, w) => { const k = this.block(TransformBlock); k.complementW = w; v.point.connectTo(k.vector); world.connectTo(k.transform); return new Val(this, k.output, 'v4'); };
        this.worldPos = toWorld(position, 1);
        this.worldNormal = toWorld(normal, 0);
        const clip = this.block(TransformBlock);
        this.worldPos.point.connectTo(clip.vector);
        viewProj.connectTo(clip.transform);
        const out = this.block(VertexOutputBlock);
        clip.output.connectTo(out.vector);
        nm.addOutputNode(out);
        // Everything after this is per pixel: left neutral, Babylon would work any math that needs only vertex data (the
        // metres, the noise, the tiling) in the vertex shader and pass each result over as its own varying, past
        // WebGPU's 16 once the shadow cascades take theirs. Only the world position, normal and uvs cross over
        this.perPixel = true;
    }

    block(Kind) { const k = new Kind(Kind.name); if (this.perPixel) k.target = NodeMaterialBlockTargets.Fragment; return k; }
    system(value) { const k = new InputBlock(`sys${value}`); k.setAsSystemValue(value); return k.output; }
    attribute(name, type) {
        if (!this.attrs[name]) { const k = new InputBlock(name); k.setAsAttribute(name); this.attrs[name] = new Val(this, k.output, type); }
        return this.attrs[name];
    }
    // A constant (number, [x, y], [x, y, z]) or a uniform the game changes later (`uniform`: its InputBlock, .value)
    const(v) {
        const arr = Array.isArray(v) ? v : [v], type = ['f', 'f', 'v2', 'v3', 'v4'][arr.length];
        const k = new InputBlock('c', undefined, { f: T.Float, v2: T.Vector2, v3: T.Vector3, v4: T.Vector4 }[type]);
        k.value = type === 'f' ? arr[0] : type === 'v2' ? new Vector2(...arr) : type === 'v3' ? new Vector3(...arr) : new Vector4(...arr);
        k.isConstant = true;
        return new Val(this, k.output, type);
    }
    uniform(name, value) {
        const k = new InputBlock(name, undefined, typeof value === 'number' ? T.Float : value instanceof Color3 ? T.Color3 : T.Vector3);
        k.value = value;
        const v = new Val(this, k.output, typeof value === 'number' ? 'f' : 'v3');
        v.block = k;
        return v;
    }
    val(v) { return v instanceof Val ? v : this.const(v); }
    // a scalar spread to n components
    splat(v, type) {
        if (type === 'f' || v.type === type) return v;
        const k = this.block(VectorMergerBlock);
        for (const c of ['x', 'y', 'z', 'w'].slice(0, SIZE[type])) v.point.connectTo(k[c]);
        return new Val(this, type === 'v2' ? k.xy : type === 'v3' ? k.xyz : k.xyzw, type);
    }
    math(Kind, a, b) {
        a = this.val(a); b = this.val(b);
        const type = SIZE[a.type] >= SIZE[b.type] ? a.type : b.type;
        if (Kind === MultiplyBlock && (a.type === 'f') !== (b.type === 'f')) { // vector × scalar
            const [vec, s] = a.type === 'f' ? [b, a] : [a, b], k = this.block(ScaleBlock);
            vec.point.connectTo(k.input); s.point.connectTo(k.factor);
            return new Val(this, k.output, vec.type);
        }
        const k = this.block(Kind);
        this.splat(a, type).point.connectTo(k.left);
        this.splat(b, type).point.connectTo(k.right);
        return new Val(this, k.output, type);
    }
    vec2(x, y) { const k = this.block(VectorMergerBlock); this.val(x).point.connectTo(k.x); this.val(y).point.connectTo(k.y); return new Val(this, k.xy, 'v2'); }
    vec3(x, y, z) { const k = this.block(VectorMergerBlock); for (const [c, v] of [['x', x], ['y', y], ['z', z]]) this.val(v).point.connectTo(k[c]); return new Val(this, k.xyz, 'v3'); }
    mix(a, b, t) {
        a = this.val(a); b = this.val(b);
        const type = SIZE[a.type] >= SIZE[b.type] ? a.type : b.type, k = this.block(LerpBlock);
        this.splat(a, type).point.connectTo(k.left); this.splat(b, type).point.connectTo(k.right);
        this.splat(this.val(t), type).point.connectTo(k.gradient);
        return new Val(this, k.output, type);
    }
    step(edge, v) { const k = this.block(StepBlock); this.val(v).point.connectTo(k.value); this.val(edge).point.connectTo(k.edge); return new Val(this, k.output, 'f'); }
    smoothstep(e0, e1, v) { const k = this.block(SmoothStepBlock); this.val(v).point.connectTo(k.value); this.val(e0).point.connectTo(k.edge0); this.val(e1).point.connectTo(k.edge1); return new Val(this, k.output, 'f'); }
    // simplex noise of a 2D point (about -1..1)
    noise(p2, freq) {
        const k = this.block(SimplexPerlin3DBlock);
        const p = p2.mul(freq);
        this.vec3(p.x, p.y, 0).point.connectTo(k.seed);
        return new Val(this, k.output, 'f');
    }
    // a texture at uv: { rgb, r, a }; linear: an sRGB colour image converted to linear light (data maps stay raw). Every lookup of one image shares one
    // ImageSourceBlock, so the shader binds it once however often it is sampled (WebGPU allows 16 per stage by default)
    texture(tex, uv, { linear = false } = {}) {
        const k = this.block(TextureBlock);
        let src = (this.sources ||= new Map()).get(tex);
        if (!src) { src = new ImageSourceBlock('image'); src.texture = tex; this.sources.set(tex, src); }
        src.source.connectTo(k.source);
        k.convertToLinearSpace = linear;
        uv.point.connectTo(k.uv);
        return { rgb: new Val(this, k.rgb, 'v3'), r: new Val(this, k.r, 'f'), a: new Val(this, k.a, 'f') };
    }
    // World position in metres on the ground plane (x, z) for a scene of `sc` world units a metre
    metres(sc) { return (this._metres ||= this.vec2(this.worldPos.x, this.worldPos.z).div(sc)); }

    // Physically based finish: base colour, roughness, metalness and a tangent-space normal map colour (0..1) sampled at
    // uv; scene lights with their shadows, the environment (sky) reflection, fog. Returns the NodeMaterial, built
    pbr({ color, roughness, metallic = 0, normal = null, uv = null }) {
        const view = this.system(NodeMaterialSystemValues.View), cam = this.system(NodeMaterialSystemValues.CameraPosition);
        const pbr = this.block(PBRMetallicRoughnessBlock);
        this.worldPos.point.connectTo(pbr.worldPosition);
        this.worldNormal.point.connectTo(pbr.worldNormal);
        view.connectTo(pbr.view);
        cam.connectTo(pbr.cameraPosition);
        if (normal) {
            const pn = this.block(PerturbNormalBlock);
            this.worldPos.point.connectTo(pn.worldPosition);
            this.worldNormal.point.connectTo(pn.worldNormal);
            uv.point.connectTo(pn.uv);
            normal.point.connectTo(pn.normalMapColor);
            this.const(1).point.connectTo(pn.strength);
            pn.output.connectTo(pbr.perturbedNormal);
        }
        this.val(color).point.connectTo(pbr.baseColor);
        this.val(metallic).point.connectTo(pbr.metallic);
        this.val(roughness).point.connectTo(pbr.roughness);
        // the sky's light (scene.environmentTexture); its camera and view inputs exist once it is plugged into the PBR block
        const refl = this.block(ReflectionBlock);
        refl.reflection.connectTo(pbr.reflection);
        this.attrs.position.point.connectTo(refl.position);
        this.system(NodeMaterialSystemValues.World).connectTo(refl.world);
        if (refl.cameraPosition && !refl.cameraPosition.isConnected) cam.connectTo(refl.cameraPosition);
        if (refl.view && !refl.view.isConnected) view.connectTo(refl.view);
        const fog = this.block(FogBlock);
        this.worldPos.point.connectTo(fog.worldPosition);
        view.connectTo(fog.view);
        pbr.lighting.connectTo(fog.input);
        this.system(NodeMaterialSystemValues.FogColor).connectTo(fog.fogColor);
        const out = this.block(FragmentOutputBlock);
        fog.output.connectTo(out.rgb);
        this.nm.addOutputNode(out);
        this.nm.build(false);
        return this.nm;
    }
}

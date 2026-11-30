// The circuit's barriers drawn (barriers.js says where every piece goes): concrete, Armco rails and the debris fence as
// merged meshes, posts, tyre stacks and TecPro blocks as thin instances (one draw call a kind, a matrix per piece)
import { Material } from '@babylonjs/core/Materials/material.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import '@babylonjs/core/Meshes/thinInstanceMesh.js'; // thinInstanceSetBuffer (a no-op without it)
import { barrierPlacements, mergedBoxes, ARMCO, TYRE, TECPRO, CONCRETE_DEEP_M } from '../barriers.js';

const pbr = (scene, name, color, { metallic = 0, roughness = 0.8, ...more } = {}) => {
    const m = new PBRMaterial(name, scene);
    Object.assign(m, { albedoColor: Color3.FromHexString(color).toLinearSpace(), metallic, roughness, ...more });
    return m;
};

function merged(scene, name, arrays, material, parent) {
    const mesh = new Mesh(name, scene, parent);
    mesh.sideOrientation = Material.CounterClockWiseSideOrientation; // wound as three.js did (a right-handed scene's Mesh expects clockwise)
    const vd = new VertexData();
    vd.positions = arrays.positions; vd.indices = arrays.indices; vd.uvs = arrays.uvs;
    vd.normals = [];
    VertexData.ComputeNormals(arrays.positions, arrays.indices, vd.normals, { useRightHandedSystem: true }); // wound as three.js did
    vd.applyToMesh(mesh);
    mesh.material = material;
    mesh.receiveShadows = true;
    mesh.freezeWorldMatrix();
    return mesh;
}

// One thin-instance batch: a unit mesh (base at y = 0) scaled and turned per piece, optionally coloured per piece
function batch(source, list, size, color = null) {
    const m = new Float32Array(list.length * 16), c = color ? new Float32Array(list.length * 4) : null;
    const S = new Vector3(), q = new Quaternion(), T = new Vector3(), M = new Matrix();
    list.forEach((p, i) => {
        S.set(...size(p));
        Quaternion.RotationAxisToRef(Vector3.Up(), -p.rot, q); // our angle runs from +x toward +z
        T.set(p.x, p.y0, p.z);
        Matrix.ComposeToRef(S, q, T, M);
        M.copyToArray(m, i * 16);
        if (c) { const k = color(p); c.set([k.r, k.g, k.b, 1], i * 4); }
    });
    source.thinInstanceSetBuffer('matrix', m, 16, true);
    if (c) source.thinInstanceSetBuffer('color', c, 4, true);
    source.receiveShadows = true;
    return source;
}

// textures: render/trackMaterials.js loadTrackTextures (concrete, fence); heights: { ground, road } in world units
export function buildBarriers(scene, walls, textures, sc, heights) {
    const P = barrierPlacements(walls, sc, heights), root = new TransformNode('barriers', scene), tex = (name, map) => textures?.[name]?.[map] || null;
    const unitBox = (name) => { const b = MeshBuilder.CreateBox(name, { size: 1 }, scene); b.bakeTransformIntoVertices(Matrix.Translation(0, 0.5, 0)); b.parent = root; return b; };
    if (P['concrete:block']) {
        const m = pbr(scene, 'concrete', '#d8d4cc', { albedoTexture: tex('concrete', 'diff'), bumpTexture: tex('concrete', 'nor'), roughness: 1 });
        if (tex('concrete', 'rough')) { m.metallicTexture = tex('concrete', 'rough'); m.useRoughnessFromMetallicTextureGreen = false; m.useRoughnessFromMetallicTextureAlpha = false; }
        merged(scene, 'concrete', mergedBoxes(P['concrete:block'], sc, CONCRETE_DEEP_M, textures?.concrete?.sizeM?.[0] || 2), m, root);
    }
    if (P['armco:rail']) merged(scene, 'armco', mergedBoxes(P['armco:rail'], sc, ARMCO.depth, 1), pbr(scene, 'armco', '#c9ced4', { metallic: 0.8, roughness: 0.35 }), root);
    if (P['armco:post']) batch(Object.assign(unitBox('armco posts'), { material: pbr(scene, 'post', '#6b7077', { metallic: 0.6, roughness: 0.5 }) }), P['armco:post'], (q) => [0.15 * sc, q.h, 0.15 * sc]);
    if (P['tyres:stack']) { // a stack of tyres, 1 unit tall (scaled to the stack's height): open sides, a cap on top
        const n = Math.round(1 / TYRE.tall), parts = [];
        for (let k = 0; k < n; k++) {
            const t = MeshBuilder.CreateCylinder('tyre', { diameterTop: TYRE.r * sc * 1.94, diameterBottom: TYRE.r * sc * 2, height: 0.92 / n, tessellation: 9, cap: Mesh.NO_CAP }, scene);
            t.position.y = (k + 0.5) / n;
            parts.push(t);
        }
        const cap = MeshBuilder.CreateDisc('cap', { radius: TYRE.r * sc * 0.97, tessellation: 9 }, scene);
        cap.rotation.x = Math.PI / 2;
        cap.position.y = 1 - 0.04 / n;
        parts.push(cap);
        const stack = Mesh.MergeMeshes(parts, true, true);
        stack.name = 'tyre stacks';
        stack.parent = root;
        stack.material = pbr(scene, 'tyres', '#1b1b1b', { roughness: 0.92, backFaceCulling: false });
        batch(stack, P['tyres:stack'], (q) => [1, q.h, 1]);
    }
    if (P['tecpro:block']) { // colours unconfirmed per circuit
        const blue = Color3.FromHexString('#2b5cab').toLinearSpace(), red = Color3.FromHexString('#c0392b').toLinearSpace();
        batch(Object.assign(unitBox('tecpro'), { material: pbr(scene, 'tecpro', '#ffffff', { roughness: 0.7 }) }), P['tecpro:block'], (q) => [TECPRO.len * sc * 0.98, q.h, TECPRO.deep * sc], (q) => (q.alt ? red : blue));
    }
    if (P['fence:mesh']) {
        const alpha = tex('fence', 'alpha');
        const m = pbr(scene, 'fence', '#d8dde2', { albedoTexture: tex('fence', 'diff'), opacityTexture: alpha, metallic: 0.6, roughness: 0.5, backFaceCulling: false });
        // the alpha photo is greyscale RGB (no alpha channel): opacity is its brightness
        if (alpha) { alpha.getAlphaFromRGB = true; m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST; m.alphaCutOff = 0.5; m.useAlphaFromAlbedoTexture = false; } else m.alpha = 0.22;
        merged(scene, 'fence', mergedBoxes(P['fence:mesh'], sc, 0, textures?.fence?.sizeM?.[0] || 2), m, root);
    }
    if (P['fence:post']) batch(Object.assign(unitBox('fence posts'), { material: pbr(scene, 'fence post', '#8a9096', { metallic: 0.6, roughness: 0.5 }) }), P['fence:post'], (q) => [0.1 * sc, q.h, 0.1 * sc]);
    return root;
}

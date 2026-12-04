// The day sky's diffuse light: Babylon 9 defines BaseTexture.sphericalPolynomial only in a side-effect module. Without
// the import in stage.js the getter is a stub returning undefined and every face turned from the sun went near black.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

test('stage.js loads the module that gives the sky light its diffuse part', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'render', 'stage.js'), 'utf8');
    assert.match(src, /import '@babylonjs\/core\/Materials\/Textures\/baseTexture\.polynomial\.js'/);
    const { BaseTexture } = await import('@babylonjs/core/Materials/Textures/baseTexture.js');
    await import('@babylonjs/core/Materials/Textures/baseTexture.polynomial.js');
    const get = Object.getOwnPropertyDescriptor(BaseTexture.prototype, 'sphericalPolynomial').get;
    assert.notStrictEqual(get.call({ _texture: { _sphericalPolynomial: 'sh' } }), undefined, 'still the stub getter');
});

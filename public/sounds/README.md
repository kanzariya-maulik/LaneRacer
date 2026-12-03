# Sounds

**Engine:** one sound for every car, the recorded clips from the downforce-web project (`engine_idle.ogg`,
`engine_rev.ogg`, `engine_electric.ogg`, `engine_overrun.ogg`, `engine_shift.ogg`), played the way downforce-web plays
them (`js/audio/audio.js`): idle and rev loops pitched by the revs, the electric whine with speed, overrun on a lift
at high revs, the shift clip on every gear change. Other cars use the rev loop in 3D. Safari can't decode Ogg: there
the engine is silent.

**Everything else** (start beeps, DRS clunk, wind, kerbs) is synthesised. To replace one of those with a recording you
have the rights to, put the file in this folder and list it in `manifest.json`:

```json
{ "beep": "light.ogg", "lights_out": "lights_out.ogg", "drs": "drs.ogg", "kerb": "kerb.ogg" }
```

A file that fails to load is skipped and the synth plays instead (warning in the console).

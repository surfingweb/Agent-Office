// Post-processing (ambient occlusion, bloom, tilt-shift, tone mapping). Loaded lazily, in its own
// chunk, so the office appears before the effects library has arrived.
import { EffectComposer, N8AO, Bloom, SMAA, ToneMapping, Vignette, TiltShift2, HueSaturation, BrightnessContrast } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import { useOffice } from './store.js';

const TM = { aces: ToneMappingMode.ACES_FILMIC, agx: ToneMappingMode.AGX, neutral: ToneMappingMode.NEUTRAL };
const tm = (() => { try { return new URLSearchParams(location.search).get('tm') || 'neutral'; } catch { return 'neutral'; } })();
const FX = (() => { try { return (new URLSearchParams(location.search).get('fx') ?? 'ao,bloom,tilt,vig').split(','); } catch { return []; } })();
export default function Effects() {
  const night = useOffice((s) => s.sky.lamps > 0.5);
  const boss = useOffice((s) => s.boss);
  const cinema = useOffice((s) => s.cinema);
  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      {FX.includes('ao') && <N8AO aoRadius={1.4} distanceFalloff={0.6} intensity={night ? 2.4 : 3.2} quality="high" halfRes={false} />}
      {FX.includes('bloom') && <Bloom mipmapBlur intensity={night ? 0.85 : 0.45} luminanceThreshold={0.82} luminanceSmoothing={0.25} radius={0.7} />}
      {FX.includes('tilt') && <TiltShift2 blur={boss || cinema ? 0.0 : 0.05} taper={0.7} />}
      {FX.includes('grade') && <HueSaturation saturation={0.12} />}
      {FX.includes('grade') && <BrightnessContrast contrast={0.1} />}
      <ToneMapping mode={TM[tm] ?? ToneMappingMode.NEUTRAL} />
      {FX.includes('vig') && <Vignette eskil={false} offset={0.28} darkness={0.5} />}
      <SMAA />
    </EffectComposer>
  );
}

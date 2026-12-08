import { Snowflake } from 'lucide-react';
import { useLocale } from './ui';

const snowmanURL = new URL('./media/winter-snowman.svg?no-inline', import.meta.url).href;

export type WinterPreviewMode = 'auto' | 'winter' | 'off';

export function isWinter(osloDay: string): boolean {
  const month = osloDay.slice(5, 7);
  return month === '12' || month === '01' || month === '02';
}

export function WinterDecor() {
  return <div className="winter-decor" aria-hidden="true">
    <div className="winter-garland">
      {Array.from({ length: 9 }, (_, index) => <span className="winter-light" key={index}/>)}
    </div>
    <Snowflake className="winter-flake" size={20} strokeWidth={1.25}/>
    <Snowflake className="winter-flake-small" size={13} strokeWidth={1.25}/>
  </div>;
}

export function WinterSnow() {
  return <div className="winter-snow" aria-hidden="true"/>;
}

export function WinterProjectDecor() {
  return <div className="winter-decor" aria-hidden="true">
    <img className="project-snowman" src={snowmanURL} alt="" width={148} height={176} decoding="async"/>
  </div>;
}

export function WinterPreview({ current, onChange }: { current: WinterPreviewMode; onChange: (value: WinterPreviewMode) => void }) {
  const { t } = useLocale();
  return <label className="season-preview">{t('previewSeason')}
    <select value={current} onChange={(event) => {
      const value = event.currentTarget.value;
      onChange(value === 'winter' || value === 'off' ? value : 'auto');
    }}>
      <option value="auto">{t('seasonAuto')}</option>
      <option value="winter">{t('winter')}</option>
      <option value="off">{t('decorOff')}</option>
    </select>
  </label>;
}

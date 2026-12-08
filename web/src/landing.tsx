import { ArrowUpRight, Bot, CalendarDays, ClipboardCheck, Clock, CodeXml, Send, Tag, Workflow } from 'lucide-react';
import { telegramURL } from './contacts';
import { Brand, LanguagePicker, ThemePicker, useLocale } from './ui';
import { lessonPrice } from './i18n';
import { WinterDecor, WinterProjectDecor } from './season';

export function Header({ winter }: { winter: boolean }) {
  return <header className="top public-header"><div className="wrap top-inner">
    <Brand winter={winter}/>
    <div className="top-tools"><ThemePicker/><LanguagePicker/></div>
  </div></header>;
}

export function AboutLessons({ winter, primary }: { winter: boolean; primary: boolean }) {
  const { t } = useLocale();
  const Heading = primary ? 'h1' : 'h2';
  return <section className={'overview lesson-intro' + (winter ? ' has-winter-decor' : '')} aria-labelledby="lesson-intro-title">
    {winter && <WinterDecor/>}
    <div>
      <Heading className="lesson-title" id="lesson-intro-title">{t('aboutTitle')}</Heading>
      <p>{t('aboutDescription')}</p>
      <div className="hero-price"><Tag className="price-mark" size={16} aria-hidden="true"/><strong>{lessonPrice}</strong>
        <span>{t('perLesson')}</span><span className="price-divider" aria-hidden="true"/><span>{t('bothModes')}</span></div>
    </div>
    <ol className="lesson-facts" role="list">
      {([
        ['aboutAge', 'aboutAgeDetail'],
        ['aboutIndividual', 'aboutIndividualDetail'],
        ['aboutLaptop', 'aboutLaptopDetail'],
      ] as const).map(([title, detail], index) => <li key={title}>
        <span className="lesson-fact-number" aria-hidden="true">{index + 1}</span>
        <div><strong>{t(title)}</strong><p>{t(detail)}</p></div>
      </li>)}
    </ol>
  </section>;
}

export function Steps() {
  const { t } = useLocale();
  return <section aria-labelledby="steps-title">
    <h2 className="section-caption" id="steps-title">{t('how')}</h2>
    <div className="steps">
      {([['step1', 'step1Description', CalendarDays], ['step2', 'step2Description', Clock], ['step3', 'step3Description', ClipboardCheck]] as const)
        .map(([title, detail, Icon]) => <div key={title} className="step">
          <span className="step-icon"><Icon size={17} aria-hidden="true"/></span>
          <div><strong>{t(title)}</strong><p>{t(detail)}</p></div>
        </div>)}
    </div>
  </section>;
}

export function CustomProjects({ winter }: { winter: boolean }) {
  const { t } = useLocale();
  return <section className={'web-projects' + (winter ? ' has-winter-decor' : '')} id="web-projects" aria-labelledby="web-projects-title">
    {winter && <WinterProjectDecor/>}
    <div className="project-copy">
      <h1 id="web-projects-title">{t('projectsTitle')}</h1>
      <p>{t('projectsDescription')}</p>
      <div className="project-terms">
        <span><Tag size={15} aria-hidden="true"/>{t('projectsPrice')}</span>
        <span><Clock size={15} aria-hidden="true"/>{t('projectsTime')}</span>
      </div>
    </div>
    <ul className="project-facts" role="list">
      {([['projectsWeb', CodeXml], ['projectsBots', Bot], ['projectsAutomation', Workflow]] as const)
        .map(([label, Icon]) => <li key={label}>
          <span aria-hidden="true"><Icon size={20}/></span>{t(label)}
        </li>)}
    </ul>
    <div className="project-links">
      <a className="btn accent" href={telegramURL} target="_blank" rel="noopener noreferrer">
        <Send size={16} aria-hidden="true"/>{t('contactTelegram')}
      </a>
      <a className="btn" href="https://github.com/KurumaOfficial" target="_blank" rel="noopener noreferrer">
        GitHub<ArrowUpRight size={16} aria-hidden="true"/>
      </a>
    </div>
  </section>;
}

export function Footer({ today }: { today: string }) {
  const { t } = useLocale();
  const email = document.querySelector<HTMLMetaElement>('meta[name="contact-email"]')?.content;
  return <footer className="wrap footer public-footer">
    <div><b>kuruma.</b> / tutor · {today.slice(0, 4)}</div>
    {email && <a className="footer-link" href={'mailto:' + email}>{t('contacts')}</a>}
    <div>Europe/Oslo · UTC+1 / UTC+2</div>
  </footer>;
}

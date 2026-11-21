import { Icon } from './Icon';
import { dict, type Lang } from '@/i18n';

/** Lado ilustrado das telas de entrada: a proposta do curso e um fluxo de pedidos animado (só CSS). */
export function AuthArt({ lang = 'pt' }: { lang?: Lang }) {
  const t = dict(lang).auth;
  return (
    <div className="auth__art" aria-hidden="true">
      <p className="eyebrow">{t.eyebrow}</p>
      <p className="auth__headline">
        {t.headline1}
        <br />
        <span>{t.headline2}</span>
      </p>
      <p className="auth__sub">{t.sub}</p>
      <div className="auth__flow">
        <div className="auth__flow-head">
          <span>{t.flow}</span>
          <span className="live-badge">{t.running}</span>
        </div>
        <div className="auth__nodes">
          <span className="auth__node">
            <Icon name="users" size={18} />
            <b>{t.users}</b>
          </span>
          <span className="auth__wire">
            <i />
          </span>
          <span className="auth__node">
            <Icon name="lb" size={18} />
            <b>{t.lb}</b>
          </span>
          <span className="auth__wire">
            <i />
          </span>
          <span className="auth__node">
            <Icon name="server" size={18} />
            <b>{t.api}</b>
          </span>
        </div>
      </div>
      <p className="auth__foot">{t.foot}</p>
    </div>
  );
}

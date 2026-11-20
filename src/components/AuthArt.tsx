import { Icon } from './Icon';

/** Lado ilustrado das telas de entrada: a proposta do curso e um fluxo de pedidos animado (só CSS). */
export function AuthArt() {
  return (
    <div className="auth__art" aria-hidden="true">
      <p className="eyebrow">Aprenda construindo</p>
      <p className="auth__headline">
        Entenda sistemas.
        <br />
        <span>Projete para escalar.</span>
      </p>
      <p className="auth__sub">Cada lição é uma simulação ao vivo: você mexe nos parâmetros, derruba servidores e vê o p95, os erros e o custo reagirem.</p>
      <div className="auth__flow">
        <div className="auth__flow-head">
          <span>Arquitetura em execução</span>
          <span className="live-badge">operando</span>
        </div>
        <div className="auth__nodes">
          <span className="auth__node">
            <Icon name="users" size={18} />
            <b>Usuários</b>
          </span>
          <span className="auth__wire">
            <i />
          </span>
          <span className="auth__node">
            <Icon name="lb" size={18} />
            <b>Balanceador</b>
          </span>
          <span className="auth__wire">
            <i />
          </span>
          <span className="auth__node">
            <Icon name="server" size={18} />
            <b>API + cache</b>
          </span>
        </div>
      </div>
      <p className="auth__foot">Aprenda no seu ritmo · Experimente sem medo · Entenda cada trade-off</p>
    </div>
  );
}

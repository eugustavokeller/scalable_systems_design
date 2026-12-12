/**
 * Aviso no Telegram (ADR 0022): o dono do curso recebe uma mensagem quando alguém completa o perfil.
 * Bot do próprio dono (TELEGRAM_BOT_TOKEN) e o chat dele (TELEGRAM_CHAT_ID). Falha de rede só vira log:
 * o cadastro do aluno nunca espera nem quebra por causa do aviso.
 */
export function telegram(token: string, chatId: string, fetchImpl: typeof fetch = fetch) {
  return async (text: string): Promise<void> => {
    try {
      const r = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!r.ok) console.error(`telegram: HTTP ${r.status}`);
    } catch (e) {
      console.error(`telegram: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
}

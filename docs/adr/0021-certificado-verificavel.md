# ADR 0021: Certificado verificável

- **Status:** aceito
- **Data:** 2026-12-12
- **Afeta:** `server/app.ts` (`/api/certificado`), `server/db.ts` (v8), `server/auth.ts`, `src/course/order.ts` (novo), `src/components/Certificate.tsx`, `src/components/CertificateSheet.tsx` (novo), `src/components/VerifyCertificate.tsx` (novo), `src/pages/verificar.astro` (novo), `src/styles/platform.css`, `Dockerfile`

## Contexto

O certificado era montado só no navegador, com o nome digitado na hora: qualquer um podia imprimir um. O Gustavo pediu que ele fosse verificável por terceiros (recrutador, empresa), com um layout melhor e o selo de apoiador para quem contribui.

## Decisões

- **Emitido pela API, um por conta.** Com o curso completo, a página chama `POST /api/certificado`. A API confere o progresso **salvo na conta** contra a lista de lições (`src/course/order.ts`, sem imports para a API poder ler) e recusa se faltar alguma. O nome vem do **perfil**, não de um campo livre; para mudar, muda o perfil e o certificado acompanha. Emitir de novo mantém o código e a data.
- **Código curto e público.** `BTS-XXXX-XXXX`, 8 caracteres de um alfabeto sem letras que se confundem (31⁸ ≈ 850 bilhões de combinações), gerado com `randomBytes`. Fica impresso no certificado junto com um QR code para `/verificar?c=CODIGO`.
- **Verificação sem conta.** `/verificar` (e `/en/verify`) é pública e mostra o certificado como está no registro: nome, data, lições, acertos, desafios, nível, domínio e selo. Quem recebeu o papel compara; se algo difere, foi alterado. A consulta tem limite por IP (60 por minuto).
- **Selo de apoiador ao vivo.** O selo (apoiador ou apoiador ouro) vem do nível de hoje, não de quando o certificado saiu: contribuição reembolsada tira o selo também na verificação.
- **Domínio conferido.** O selo de domínio só sai com 90% ou mais de acertos.
- **Conta excluída invalida.** Excluir a conta apaga o certificado; o código passa a responder "não encontrado".
- **Layout de documento.** A4 deitado, moldura dupla com cantos, nome em destaque, quatro dados em cartões, assinatura do autor, medalhas (domínio, apoiador, apoiador ouro) e o QR code. As medidas são relativas à largura (`cqw`), então a tela e o PDF saem iguais.

## Limites

O progresso é registrado pelo navegador do aluno e salvo na conta; a verificação atesta que **esta conta concluiu o curso neste site**, não que a pessoa foi avaliada presencialmente. O texto do certificado e da página de verificação diz isso.

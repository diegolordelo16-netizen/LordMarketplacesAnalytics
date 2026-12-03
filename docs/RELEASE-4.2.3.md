# Lord Analytics 4.2.3 — candidato a release

Base: master d64fbf4304da5c8a7225949a89064196c2c405e0 (PR #92, CI 47159580499 aprovada). Versão de distribuição alinhada entre pacote raiz, lockfile, serviço, extensão e instalador; biblioteca privada @mi/shared mantém sua versão independente.

Preserva Cockpit, Director, Qwen local opcional, OCR/OmniParser, conciliação histórica e demais funcionalidades. PR #91 permanece separado. A validação do candidato inclui instalação/desinstalação, atualização/rollback, extensão, coleta sintética no Chromium, Cockpit instalado e benchmark seletivo Qwen local. Os binários candidatos são artefatos internos da CI; não representam release publicada. O Qwen opcional é provisionado separadamente do EXE padrão. A validação com contas comerciais reais permanece pendente. Não há resultados atribuídos à CI deste candidato antes da execução.

A publicação requer autorização expressa; não criar tag nem release nesta etapa.

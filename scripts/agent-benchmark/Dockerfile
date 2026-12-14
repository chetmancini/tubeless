FROM node:24-bookworm
RUN npm install --global --no-audit --no-fund \
      @openai/codex@0.177.4 \
      @anthropic-ai/claude-code@2.1.346 \
      @earendil-works/pi-coding-agent@1.4.0 \
    && npm cache clean --force \
    && codex --version && claude --version && pi --version
WORKDIR /work
USER node

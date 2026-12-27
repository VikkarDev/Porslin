FROM node:24-alpine
WORKDIR /app
COPY package.json LICENSE ./
COPY public public
COPY src src
RUN mkdir data && chown node:node data
ENV HOST=0.0.0.0
USER node
EXPOSE 3210
HEALTHCHECK --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:3210/').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/server.js"]

FROM node:26-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src src
COPY web web
COPY brand brand
# The leads and whatever the server's own model has checked live on this volume. Without them the server only answers
# from the graph in the image.
RUN mkdir -p data && chown -R node data web
VOLUME /app/data
USER node
ENV HOST=0.0.0.0 PORT=8080
EXPOSE 8080
CMD ["node", "--disable-warning=ExperimentalWarning", "src/serve.ts"]

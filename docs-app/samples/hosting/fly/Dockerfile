# Dockerfile of the worker. NOT RUN: nobody built this image.
FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY dist/ ./
CMD ["node", "worker.js"]

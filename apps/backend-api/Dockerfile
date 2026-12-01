FROM node:22-bookworm-slim
WORKDIR /workspace
COPY . .
RUN npm install \
    && npm run build --workspace=@cloud-ide/shared \
    && npm run build --workspace=@cloud-ide/backend-api
ENV NODE_ENV=production
EXPOSE 4000
CMD ["npm", "run", "start", "--workspace=@cloud-ide/backend-api"]

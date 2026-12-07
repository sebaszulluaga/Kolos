FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY public ./public
COPY scripts ./scripts
RUN mkdir -p /var/data
ENV PORT=3000
ENV DATA_DIR=/var/data
VOLUME ["/var/data"]
EXPOSE 3000
CMD ["npm", "start"]

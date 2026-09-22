FROM node:22-alpine AS frontend
WORKDIR /build/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim AS app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    BEFORE_THE_BOUNCE_DATA=/tmp/opendata-basketball/data
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends git git-lfs \
    && git lfs install --system \
    && rm -rf /var/lib/apt/lists/*
COPY requirements-web.txt ./
RUN pip install --no-cache-dir -r requirements-web.txt
COPY src/ src/
COPY backend/ backend/
COPY scripts/prepare_web_data.py scripts/prepare_web_data.py
RUN git clone --depth 1 https://github.com/SkillCorner/opendata-basketball.git /tmp/opendata-basketball \
    && python scripts/prepare_web_data.py --data-root /tmp/opendata-basketball/data --output /app/prepared_data \
    && rm -rf /tmp/opendata-basketball
COPY --from=frontend /build/frontend/dist frontend/dist
EXPOSE 8000
CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000}"]

FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    MALLOC_ARENA_MAX=2 \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    PORT=10000

WORKDIR /app

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r ./backend/requirements.txt

# Pre-cache Chroma ONNX embedding model at build time to avoid 512MB runtime OOM on Render Free
RUN python -c "import chromadb.utils.embedding_functions as ef; ef.DefaultEmbeddingFunction()(['warmup'])"

COPY backend/ ./backend/
COPY data/ ./data/
COPY chroma_db/ ./chroma_db/
COPY apps/website/ ./apps/website/

EXPOSE 10000

# ponytail: single worker fits Render Free 512MB RAM; raise workers only on >=1GB plans.
CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-10000} --workers 1"]

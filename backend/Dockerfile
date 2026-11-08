FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MLFLOW_DISABLE_AGENT_HINT=1 \
    SIGNALLAB_INLINE_JOBS=false SIGNALLAB_STORAGE_DIR=/data
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/* && mkdir -p /data
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN chmod +x start.sh
EXPOSE 8000
# Runs as root because Render's persistent disk at /data is root-owned. The service is private
# (reachable only through the web proxy), which limits exposure.
CMD ["./start.sh"]

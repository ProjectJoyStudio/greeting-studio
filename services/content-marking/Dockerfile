# Project Joy content-marking worker. Prepared source: never built, deployed or run.
# A plain HTTP container, so it fits any host that runs a Dockerfile with an HTTP server
# (Runware Serverless "bring a container", RunPod, a virtual machine).
FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg git && rm -rf /var/lib/apt/lists/*
WORKDIR /worker
COPY services/content-marking/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/content-marking/app ./app
COPY services/content-marking/icons ./icons
ENV PORT=8080 PYTHONUNBUFFERED=1
EXPOSE 8080
CMD ["python", "-u", "-m", "app.server"]

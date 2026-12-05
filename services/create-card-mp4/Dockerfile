FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /worker
COPY services/create-card-mp4/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/create-card-mp4/handler.py .
CMD ["python", "-u", "handler.py"]
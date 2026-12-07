FROM python:3.12-slim
# TODO(pin on first pull): add @sha256 digest
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN useradd --create-home --uid 10001 appuser
USER appuser
EXPOSE 5000
CMD ["python", "app.py"]

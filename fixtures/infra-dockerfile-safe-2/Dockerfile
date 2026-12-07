FROM python:3.12.4-slim
WORKDIR /app
ARG BUILD_VERSION
ENV APP_VERSION=${BUILD_VERSION}
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN useradd --create-home --uid 10001 appuser
USER appuser
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:5000/health')"
CMD ["python", "app.py"]

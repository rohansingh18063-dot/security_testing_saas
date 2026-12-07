FROM python:3.12.4-slim
WORKDIR /app
ENV DB_PASSWORD=changeme-fixture-not-real
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
USER root
EXPOSE 5000
CMD ["python", "app.py"]

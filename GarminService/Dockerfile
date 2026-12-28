# Replaces the Nixpacks build, whose Ubuntu and Python packages were pinned to old versions.
FROM python:3.13-alpine
RUN apk upgrade --no-cache && apk add --no-cache tzdata
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir --disable-pip-version-check -r requirements.txt && pip uninstall -y pip
COPY *.py ./
EXPOSE 8788
CMD ["python", "main.py"]

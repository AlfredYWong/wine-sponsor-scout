# Wine sponsor scout. Plain Python, no OpenClaw (see Wine_Sponsor_Agent_Plan.md §2).
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /data /opt/scout && chmod 777 /data
WORKDIR /opt/scout
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY scout/ /opt/scout/scout/
ENV PORT=8080 DATA_DIR=/data PYTHONUNBUFFERED=1
EXPOSE 8080
# tini stays PID 1 (reaps zombies, forwards signals). Maritime overrides PORT; the app binds to $PORT.
ENTRYPOINT ["tini", "-s", "--"]
CMD ["python", "-m", "scout.server"]

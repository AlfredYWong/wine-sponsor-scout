# Wine sponsor scout. Plain Python, no OpenClaw (see Wine_Sponsor_Agent_Plan.md §2).
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /data /opt/scout && chmod 777 /data
WORKDIR /opt/scout
COPY spike/ /opt/scout/spike/
ENV PORT=8080 DATA_DIR=/data PYTHONUNBUFFERED=1
EXPOSE 8080
# tini stays PID 1 (reaps zombies, forwards signals); the app never exits on its own.
ENTRYPOINT ["tini", "-s", "--"]
CMD ["python", "/opt/scout/spike/app.py"]

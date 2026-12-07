FROM debian:12.7-slim
WORKDIR /srv
COPY vendor/tool.tar.gz /tmp/tool.tar.gz
RUN tar -xzf /tmp/tool.tar.gz -C /opt && rm /tmp/tool.tar.gz
COPY run.sh /srv/run.sh
RUN useradd --uid 10002 svc
USER svc
HEALTHCHECK --interval=30s --timeout=3s CMD test -f /tmp/alive || exit 1
CMD ["/srv/run.sh"]

FROM ubuntu:latest
WORKDIR /srv
ADD http://example.invalid/installer.sh /srv/installer.sh
ENV API_SECRET=changeme-fixture-not-real
RUN sh /srv/installer.sh
COPY . .
CMD ["/srv/run.sh"]

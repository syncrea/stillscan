# The website as an image, to preview a branch in a container. Production stays
# on GitHub Pages. nginx answers like Pages does, as a non-root user on port
# 8080 in plain HTTP; a proxy in front has to add HTTPS, which the camera needs.
#
# `pnpm nx docker-build docs`
FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03

COPY preview.nginx.conf /etc/nginx/conf.d/default.conf
COPY dist /usr/share/nginx/html/

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1

FROM golang:1.27.5-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
COPY web ./web
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/webrerun ./cmd/webrerun

FROM alpine:3.24
RUN addgroup -S -g 10001 webrerun && adduser -S -D -H -u 10001 -G webrerun webrerun \
    && mkdir -p /var/lib/webrerun/blobs /var/lib/webrerun/spool \
    && chown -R 10001:10001 /var/lib/webrerun
COPY --from=build /out/webrerun /usr/local/bin/webrerun
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/webrerun"]

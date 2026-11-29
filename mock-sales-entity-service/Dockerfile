FROM golang:1.23-alpine AS builder
WORKDIR /app
COPY go.mod ./
RUN go mod download
COPY . .
# Static binary: no libc or OpenSSL needed at runtime.
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o myapp .

# Empty base image: no OS packages, so no OS-package CVEs in the scan.
FROM scratch

COPY --from=builder /app/myapp /app/mock-sales-entity-service

# Choreo requires a non-root user with a UID between 10000 and 20000.
USER 10014

EXPOSE 9090
ENTRYPOINT ["/app/mock-sales-entity-service"]

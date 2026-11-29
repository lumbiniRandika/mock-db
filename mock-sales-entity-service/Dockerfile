FROM golang:1.23-alpine AS builder
WORKDIR /app
COPY go.mod ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o myapp .

FROM alpine:3.20.2

# Choreo requires a non-root user with a UID between 10000 and 20000.
RUN addgroup -g 10014 appgroup && \
    adduser -u 10014 -G appgroup -s /bin/sh -D appuser

WORKDIR /app
COPY --from=builder /app/myapp /app/mock-sales-entity-service
RUN chown -R appuser:appgroup /app
USER 10014

EXPOSE 9090
ENTRYPOINT ["/app/mock-sales-entity-service"]

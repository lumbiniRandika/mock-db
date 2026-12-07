# Test-only in-memory MySQL for the sales entity service's /as-user tests on Choreo.
FROM golang:1.24-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY main.go ./
RUN CGO_ENABLED=0 go build -o /mock-mysql .

FROM alpine:3.22
# Choreo runs containers as a non-root user with a UID between 10000 and 20000.
RUN adduser -D -u 10014 mock
COPY --from=builder /mock-mysql /usr/local/bin/mock-mysql
USER 10014
EXPOSE 3306
ENTRYPOINT ["/usr/local/bin/mock-mysql"]

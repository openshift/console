#!/bin/bash
# CA must use a distinct subject from the server leaf; identical DNs make
# openssl/curl treat the leaf as self-signed and reject --cacert trust.
openssl genrsa -out ca.key 2048
openssl req -new -x509 -days 365 -key ca.key \
  -subj "/C=DE/ST=NRW/L=Berlin/O=My Inc/OU=DevOps/CN=HelmTestCA" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -out ca.crt
openssl req -newkey rsa:2048 -nodes -keyout server.key \
  -subj "/C=DE/ST=NRW/L=Berlin/O=My Inc/OU=DevOps/CN=localhost" \
  -out server.csr
openssl x509 -req -days 365 -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -extfile <(printf "subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE") \
  -out server.crt

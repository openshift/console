#!/bin/bash
# CA subject must differ from the server leaf (both used to be CN=localhost).
# Identical DNs make openssl/curl report "self signed certificate" when verifying
# the leaf against ca.crt, and Helm/Go reject a scraped leaf used as --ca-file.
openssl genrsa -out ca.key 2048
openssl req -new -x509 -days 365 -key ca.key \
  -subj "/C=DE/ST=NRW/L=Berlin/O=My Inc/OU=DevOps/CN=Console Helm Test CA/emailAddress=dev@www.example.com" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" \
  -out ca.crt
openssl req -newkey rsa:2048 -nodes -keyout server.key \
  -subj "/C=DE/ST=NRW/L=Berlin/O=My Inc/OU=DevOps/CN=localhost/emailAddress=dev@www.example.com" \
  -out server.csr
openssl x509 -req -days 365 -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -extfile <(printf "subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n") \
  -out server.crt

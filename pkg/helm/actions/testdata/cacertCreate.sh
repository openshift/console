#!/bin/bash
# Trust store for curl/helm fixture TLS: the CA that signed server.crt.
# Do not scrape the leaf via openssl s_client — Helm 4 / Go crypto/x509 rejects
# a non-CA certificate used as --ca-file.
cp ./ca.crt ./cacert.pem

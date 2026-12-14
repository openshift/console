#!/bin/bash
# upload a chart to chartmuseum server
# macOS curl uses SecureTransport, which does not reliably honor a custom CA
# via --cacert; pin the server leaf instead. Helm/Go keep using cacert.pem (CA).
cd ../testdata/
curl --cert-type PEM --cacert ../actions/server.crt --data-binary "@mychart-0.1.0.tgz" https://localhost:9443/api/charts
#push mariadb chart
curl --cert-type PEM --cacert ../actions/server.crt --data-binary "@mariadb-7.3.5.tgz" https://localhost:9443/api/charts

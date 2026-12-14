#!/bin/bash
# Trust the CA from createTlsSecrets.sh (not the scraped server leaf).
cp ca.crt cacert.pem

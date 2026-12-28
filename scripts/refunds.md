# Cashfree refund setup

1. Run node scripts/refund-vm.cjs locally. Keep ~/.ltt-refunds/id_ed25519 private.
2. Create an Always Free eligible Ubuntu VM in the OCI home region with a public IPv4, SSH access and outbound HTTPS. Provide your own admin SSH public key and use ~/.ltt-refunds/oracle-cloud-init.yaml as the initialization script. Only this YAML can be uploaded as user data. Check free eligibility and capacity before creating it.
3. From a trusted VM console verify cloud-init completed and run sudo sshd -t. Get the SSH host pin with
   cut -d' ' -f2 /etc/ssh/ssh_host_ed25519_key.pub | base64 -d | sha256sum
   Confirm the outbound IPv4 with curl -4 https://checkip.amazonaws.com and add that IP in Cashfree Payment Gateway > Developers > IP Whitelisting in the appropriate environment.
4. In Netlify, production Functions only, set REFUND_SSH_IP to the VM public IPv4, REFUND_SSH_HOST_SHA256 to the 64 hexadecimal characters above and REFUND_SSH_KEY_BASE64 to the base64 encoding of the local private key file. Mark the key secret. Remove the obsolete NOBLE_PROXY_URL and redeploy. Keep Cashfree in sandbox for validation.
5. Make a new sandbox payment and cancel that test booking through the app. With sandbox credentials provided privately to the local process, run node scripts/verify-refund.cjs ltt_ORDERID using the complete test order ID. Require SUCCESS for the full amount and verify the booking was cancelled and the slot reopened. Never retry a pending refund with another ID.
6. Monitor VM availability. OCI can reclaim idle free instances. If the host changes, verify its new key independently, update Netlify and the Cashfree allowlist, remove stale entries and repeat sandbox validation.

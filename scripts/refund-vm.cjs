const fs = require('node:fs');
const path = require('node:path');
const {utils} = require('ssh2');
const dir = path.join(require('node:os').homedir(), '.ltt-refunds');
fs.mkdirSync(dir,{recursive:true,mode:0o700});
const file = path.join(dir,'id_ed25519');
if (!fs.existsSync(file)) fs.writeFileSync(file,utils.generateKeyPairSync('ed25519').private,{mode:0o600,flag:'wx'});
const key = utils.parseKey(fs.readFileSync(file));
const pub = key.type + ' ' + key.getPublicSSH().toString('base64');
const cloud = `#cloud-config
users:
  - default
  - name: lttrefund
    shell: /usr/sbin/nologin
    lock_passwd: true
    ssh_authorized_keys:
      - 'restrict,port-forwarding,permitopen="sandbox.cashfree.com:443",permitopen="api.cashfree.com:443",command="/bin/false" ${pub}'
write_files:
  - path: /etc/ssh/ltt-refund.conf
    permissions: '0644'
    content: |
      Match User lttrefund
          AuthenticationMethods publickey
          AllowTcpForwarding local
          AllowStreamLocalForwarding no
          PermitOpen sandbox.cashfree.com:443 api.cashfree.com:443
          MaxSessions 0
      Match all
runcmd:
  - echo "Include /etc/ssh/ltt-refund.conf" >> /etc/ssh/sshd_config
  - /usr/sbin/sshd -t && systemctl reload ssh
`;
fs.writeFileSync(path.join(dir,'oracle-cloud-init.yaml'),cloud);
console.log(path.join(dir,'oracle-cloud-init.yaml'));

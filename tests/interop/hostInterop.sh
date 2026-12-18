#!/bin/bash
# Copyright © 2026 Zenin Easa Panthakkalakath
#
# The BACnet and Modbus implementations Konjugate did not write (docs/proposals/bacnetAndModbus.md, "How it will be tested", item 7),
# started on a Linux computer other than Konjugate's, for tests/interop/interopCheck.mjs to check Konjugate against over the network.
# Run from a copy of this folder on that computer (it keeps everything in the folder):
#
#   ./hostInterop.sh setup    builds the BACnet Stack 1.8.0 (its device server for IP and for MS/TP, and its BACnet/IP to MS/TP
#                             router), fetches diagslave, makes a Python environment with BACpypes3 and pymodbus; needs git, a C
#                             compiler, make, socat, curl and python3 with venv (Ubuntu: apt install build-essential socat curl
#                             python3-venv)
#   ./hostInterop.sh ip       on IP: the BACnet Stack device (instance 260011, also a BBMD) on 47808, a BACpypes3 device (260012) on
#                             47809, diagslave on TCP 5020 with the check's values written into it, pymodbus on TCP 5021
#   ./hostInterop.sh routed   behind a router: the BACnet Stack's router on 47808 (network 1 on IP, network 2 on MS/TP) and a BACnet
#                             Stack device (260013) at MS/TP address 5, on a virtual serial line (a pseudo-terminal pair)
#   ./hostInterop.sh rtu      added to `ip`: diagslave and pymodbus on serial lines (RTU, 19200 8N1; a pseudo-terminal takes no
#                             parity), each line's far end served on TCP 7020 and 7021, for Konjugate's computer to bridge to a serial
#                             port of its own (socat pty,raw,echo=0,link=<path> tcp:<this computer>:7020), so that Konjugate reads
#                             through its own computer's serial driver
#   ./hostInterop.sh stop
#
# The interface and address are this computer's default route's; INTEROP_IFACE overrides them.

set -u
cd "$(dirname "$0")"
here=$(pwd)
iface=${INTEROP_IFACE:-$(ip -4 route show default | awk '{print $5; exit}')}
address=$(ip -4 -o addr show dev "$iface" | awk '{print $4; exit}')
host=${address%/*}

stopAll() {
    for name in bacserv-ip bacserv-mstp router-mstp diagslave; do pkill -x "$name"; done
    pkill -f "socat.*$here" ; pkill -f "[b]acpypesDevice.py" ; pkill -f "[p]ymodbusDevice.py"
    sleep 1
}
start() { setsid nohup "$@" < /dev/null & }

case "${1:-}" in
setup)
    mkdir -p bin
    [ -d bacnet-stack ] || git clone -q --depth 1 --branch bacnet-stack-1.8.0 https://github.com/bacnet-stack/bacnet-stack.git
    (cd bacnet-stack && make clean > /dev/null && make BACNET_PORT=linux server > ../build.log 2>&1 && cp bin/bacserv ../bin/bacserv-ip \
        && make clean > /dev/null && make BACDL=mstp BACNET_PORT=linux server >> ../build.log 2>&1 && cp bin/bacserv ../bin/bacserv-mstp \
        && make clean > /dev/null && make router-mstp >> ../build.log 2>&1 && cp bin/router-mstp ../bin/router-mstp) || { echo "The BACnet Stack did not build: see build.log"; exit 1; }
    machine=$(uname -m); case "$machine" in aarch64) folder=aarch64-linux-gnu ;; x86_64) folder=x86_64-linux-gnu ;; *) folder=arm-linux-gnueabihf ;; esac
    mkdir -p downloads/diagslave && curl -sSfL -o downloads/diagslave.tgz https://www.modbusdriver.com/downloads/diagslave.tgz \
        && tar -xzf downloads/diagslave.tgz -C downloads/diagslave && cp "downloads/diagslave/diagslave/$folder/diagslave" bin/ && chmod +x bin/diagslave
    python3 -m venv venv && ./venv/bin/pip install -q bacpypes3==0.2.0 pymodbus==3.16.3 pyserial==3.5
    ls bin; ./venv/bin/pip list 2>/dev/null | grep -iE 'bacpypes|pymodbus'
    exit 0
    ;;
ip)
    stopAll
    BACNET_IFACE=$iface BACNET_IP_PORT=47808 start ./bin/bacserv-ip 260011 "BACnet Stack on $(hostname)" > bacserv-ip.log 2>&1
    start ./venv/bin/python -I bacpypesDevice.py --name "BACpypes3 on $(hostname)" --instance 260012 --address "$address:47809" > bacpypes.log 2>&1
    start ./bin/diagslave -m tcp -p 5020 -a 1 > diagslave-tcp.log 2>&1
    start ./venv/bin/python -I pymodbusDevice.py tcp 5021 > pymodbus-tcp.log 2>&1
    sleep 2
    ./venv/bin/python -I modbusWriter.py 5020
    ;;
routed)
    stopAll
    start socat pty,raw,echo=0,link="$here/ttyRouter" pty,raw,echo=0,link="$here/ttyDevice" > socat-mstp.log 2>&1
    sleep 1
    BACNET_IFACE=$iface BACNET_IP_PORT=47808 BACNET_MSTP_IFACE="$here/ttyRouter" BACNET_MSTP_BAUD=38400 BACNET_MSTP_MAC=1 BACNET_MAX_MASTER=127 \
        BACNET_MAX_INFO_FRAMES=1 BACNET_IP_NET=1 BACNET_MSTP_NET=2 start ./bin/router-mstp > router.log 2>&1
    BACNET_IFACE="$here/ttyDevice" BACNET_MSTP_BAUD=38400 BACNET_MSTP_MAC=5 BACNET_MAX_MASTER=127 BACNET_MAX_INFO_FRAMES=1 \
        start ./bin/bacserv-mstp 260013 "BACnet Stack on MS/TP" > bacserv-mstp.log 2>&1
    ;;
rtu)
    start socat pty,raw,echo=0,link="$here/ttyDiag" pty,raw,echo=0,link="$here/ttyDiagLine" > socat-diag.log 2>&1
    start socat pty,raw,echo=0,link="$here/ttyPymodbus" pty,raw,echo=0,link="$here/ttyPymodbusLine" > socat-pymodbus.log 2>&1
    sleep 1
    start ./bin/diagslave -m rtu -b 19200 -p none -a 1 "$here/ttyDiag" > diagslave-rtu.log 2>&1
    start ./venv/bin/python -I pymodbusDevice.py rtu "$here/ttyPymodbus" 19200 N > pymodbus-rtu.log 2>&1
    sleep 2
    ./venv/bin/python -I modbusWriterRtu.py "$here/ttyDiagLine"
    start socat tcp-listen:7020,reuseaddr,fork file:"$here/ttyDiagLine",raw,echo=0 > socat-diag-tcp.log 2>&1
    start socat tcp-listen:7021,reuseaddr,fork file:"$here/ttyPymodbusLine",raw,echo=0 > socat-pymodbus-tcp.log 2>&1
    ;;
stop)
    stopAll
    exit 0
    ;;
*)
    sed -n '3,22p' "$0"
    exit 1
    ;;
esac
sleep 2
echo "On $host ($iface):"
pgrep -a 'bacserv|router|diagslave|socat|python' | cut -c1-140

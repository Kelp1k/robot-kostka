// Połączenie z robotem przez Bluetooth LE (usługa Nordic UART na ESP32).
const SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';   // telefon -> robot
const TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';   // robot -> telefon

export const bluetoothAvailable = () => typeof navigator !== 'undefined' && !!navigator.bluetooth;

export class BleTransport {
  constructor(device = null) { this.device = device; this.connected = false; this.lineFns = []; this.closeFns = []; this.buf = ''; this.chain = Promise.resolve(); }
  async connect() {
    if (!bluetoothAvailable()) throw new Error('Ta przeglądarka nie obsługuje Bluetooth. Użyj Chrome na Androidzie.');
    if (!this.device) this.device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] });
    this.device.addEventListener('gattserverdisconnected', () => { if (this.connected) { this.connected = false; this.closeFns.forEach((fn) => fn()); } });
    const server = await this.device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE);
    this.rx = await service.getCharacteristic(RX);
    const tx = await service.getCharacteristic(TX);
    const decoder = new TextDecoder();
    tx.addEventListener('characteristicvaluechanged', (e) => {
      this.buf += decoder.decode(e.target.value);
      for (let i; (i = this.buf.indexOf('\n')) >= 0;) { const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1); if (line) this.lineFns.forEach((fn) => fn(line)); }
    });
    await tx.startNotifications();
    this.connected = true;
  }
  send(text) {
    const bytes = new TextEncoder().encode(text);
    const job = async () => {
      if (!this.connected) throw new Error('Rozłączono');
      for (let i = 0; i < bytes.length; i += 20) await this.rx.writeValueWithoutResponse(bytes.slice(i, i + 20));
    };
    const next = this.chain.then(job, job);
    this.chain = next.catch(() => {});
    return next;
  }
  onLine(fn) { this.lineFns.push(fn); }
  onClose(fn) { this.closeFns.push(fn); }
}

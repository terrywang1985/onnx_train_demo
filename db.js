// db.js - IndexedDB Helper for storing Spectrograms or AudioBuffers
const DB_NAME = 'VoiceGameDB';
const DB_VERSION = 1;
const STORE_NAME = 'samples';

class VoiceDB {
    constructor() {
        this.db = null;
    }

    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);
            request.onerror = () => reject('DB Error');
            request.onsuccess = (e) => {
                this.db = e.target.result;
                resolve();
            };
            request.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    const store = db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
                    store.createIndex('label', 'label', { unique: false });
                }
            };
        });
    }

    async addSample(label, serializedData) {
        return new Promise((resolve) => {
            const tx = this.db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const entry = {
                label,
                data: serializedData, // This is now an ArrayBuffer from serializeExamples()
                timestamp: Date.now()
            };
            const request = store.add(entry);
            request.onsuccess = () => resolve(request.result);
        });
    }

    async getAllSamples() {
        if (!this.db) {
            await this.init();
        }
        return new Promise((resolve) => {
            const tx = this.db.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const request = store.getAll();
            request.onsuccess = () => resolve(request.result);
        });
    }

    async getStats() {
        if (!this.db) {
            await this.init();
        }
        const samples = await this.getAllSamples();
        const stats = {};
        samples.forEach(s => {
            stats[s.label] = (stats[s.label] || 0) + 1;
        });
        return stats;
    }

    async clearAll() {
        return new Promise((resolve) => {
            const tx = this.db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            store.clear().onsuccess = () => resolve();
        });
    }
}

window.db = new VoiceDB();

// harvester.js - 录音并提取 MFCC 特征

window.Harvester = {
    audioContext: null,
    mediaRecorder: null,
    audioChunks: [],
    isRecording: false,
    startTime: 0,
    timerInterval: null,
    analyser: null,
    canvas: null,
    canvasCtx: null,
    animationFrame: null,
    
    currentSamples: [], // 存储 {mfcc: Float32Array, label: string}
    mfccBuffer: [],     // 实时 MFCC 缓冲
    meydaAnalyzer: null,
    recordingStream: null,

    async init() {
        this.canvas = document.getElementById('waveformCanvas');
        this.canvasCtx = this.canvas.getContext('2d');

        document.getElementById('recordBtn').addEventListener('click', () => this.startRecording());
        document.getElementById('noiseBtn').addEventListener('click', () => this.startNoiseRecording());
        document.getElementById('stopBtn').addEventListener('click', () => this.stopRecording());
        document.getElementById('saveToDB').addEventListener('click', () => this.saveSamples());

        window.addEventListener('resize', () => {
            if (this.canvas) {
                this.canvas.width = this.canvas.parentElement.clientWidth;
                this.canvas.height = this.canvas.parentElement.clientHeight;
            }
        });
        window.dispatchEvent(new Event('resize'));
    },

    async startRecording() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            // 统一采样率 16000 Hz
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
            
            const source = this.audioContext.createMediaStreamSource(stream);
            this.analyser = this.audioContext.createAnalyser();
            this.analyser.fftSize = 256;
            source.connect(this.analyser);

            this.recordingStream = stream;
            this.isRecording = true;
            this.mfccBuffer = [];
            this.currentSamples = [];
            this.startTime = Date.now();

            // 用 Meyda 实时提取 MFCC
            const self = this;
            this.meydaAnalyzer = Meyda.createMeydaAnalyzer({
                audioContext: this.audioContext,
                source: source,
                bufferSize: 512,
                featureExtractors: ['mfcc', 'rms'],
                numberOfMFCCCoefficients: 40,
                numberOfMelBands: 40,
                callback: function(features) {
                    self.onAudioFeatures(features);
                }
            });
            this.meydaAnalyzer.start();
            
            // UI Update
            document.getElementById('recordBtn').classList.add('hidden');
            document.getElementById('noiseBtn').classList.add('hidden');
            document.getElementById('stopBtn').classList.remove('hidden');
            document.getElementById('recordingStatus').classList.remove('hidden');
            document.getElementById('recordingStatus').classList.add('flex');
            
            this.startTimer();
            this.drawWaveform();

        } catch (err) {
            alert('无法访问麦克风: ' + err);
        }
    },

    onAudioFeatures(features) {
        if (!features || !features.mfcc) return;
        
        const rms = features.rms || 0;
        
        // 音量低时：如果已收集足够帧，保存为一个样本
        if (rms < 0.005) {
            if (this.mfccBuffer.length >= 20) {
                console.log(`[Harvester] 检测到静音，保存样本 (${this.mfccBuffer.length} 帧)`);
                this.saveMfccSample();
            }
            this.mfccBuffer = [];
            return;
        }
        
        this.mfccBuffer.push(features.mfcc);
        
        // 超过 32 帧时保存
        if (this.mfccBuffer.length >= 32) {
            console.log(`[Harvester] 缓冲满，保存样本 (32 帧)`);
            this.saveMfccSample();
            this.mfccBuffer = [];
        }
    },

    saveMfccSample() {
        // 将 MFCC 缓冲转为 32x40 的特征（不足补零）
        const frameCount = Math.min(this.mfccBuffer.length, 32);
        const mfccData = new Float32Array(32 * 40);
        
        // 计算均值和标准差用于归一化
        let sum = 0, count = 0;
        for (let col = 0; col < frameCount; col++) {
            for (let row = 0; row < 40; row++) {
                sum += this.mfccBuffer[col][row];
                count++;
            }
        }
        const mean = count > 0 ? sum / count : 0;
        
        let sqDiffSum = 0;
        for (let col = 0; col < frameCount; col++) {
            for (let row = 0; row < 40; row++) {
                sqDiffSum += Math.pow(this.mfccBuffer[col][row] - mean, 2);
            }
        }
        const std = Math.sqrt(sqDiffSum / (count || 1)) + 1e-6;
        
        // 填充数据（归一化）
        for (let col = 0; col < 32; col++) {
            for (let row = 0; row < 40; row++) {
                if (col < frameCount) {
                    mfccData[row * 32 + col] = (this.mfccBuffer[col][row] - mean) / std;
                } else {
                    mfccData[row * 32 + col] = 0;
                }
            }
        }
        
        this.currentSamples.push({
            mfcc: Array.from(mfccData),
            frames: frameCount
        });
        
        console.log(`[Harvester] 样本已添加: 第 ${this.currentSamples.length} 个, ${frameCount} 帧, mean=${mean.toFixed(4)}, std=${std.toFixed(4)}`);
    },

    async startNoiseRecording() {
        // 静音模式：降低阈值
        await this.startRecording();
    },

    stopRecording() {
        if (!this.isRecording) return;
        
        this.isRecording = false;
        
        if (this.meydaAnalyzer) {
            this.meydaAnalyzer.stop();
            this.meydaAnalyzer = null;
        }
        
        if (this.recordingStream) {
            this.recordingStream.getTracks().forEach(t => t.stop());
        }
        
        if (this.audioContext) {
            this.audioContext.close();
        }
        
        clearInterval(this.timerInterval);
        cancelAnimationFrame(this.animationFrame);

        document.getElementById('recordBtn').classList.remove('hidden');
        document.getElementById('noiseBtn').classList.remove('hidden');
        document.getElementById('stopBtn').classList.add('hidden');
        document.getElementById('recordingStatus').classList.remove('flex');
        document.getElementById('recordingStatus').classList.add('hidden');
        
        // 如果还有未保存的缓冲
        if (this.mfccBuffer.length >= 20) {
            this.saveMfccSample();
        }
        
        this.renderSamples();
    },

    startTimer() {
        this.timerInterval = setInterval(() => {
            const ms = Date.now() - this.startTime;
            const sec = Math.floor(ms / 1000) % 60;
            const min = Math.floor(ms / 60000);
            document.getElementById('timer').innerText = 
                `${min.toString().padStart(2,'0')}:${sec.toString().padStart(2,'0')}`;
        }, 1000);
    },

    drawWaveform() {
        if (!this.isRecording) return;
        this.animationFrame = requestAnimationFrame(() => this.drawWaveform());

        const bufferLength = this.analyser.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);
        this.analyser.getByteFrequencyData(dataArray);

        this.canvasCtx.fillStyle = 'rgb(0, 0, 0)';
        this.canvasCtx.fillRect(0, 0, this.canvas.width, this.canvas.height);

        const barWidth = (this.canvas.width / bufferLength) * 2.5;
        let x = 0;

        for(let i = 0; i < bufferLength; i++) {
            const barHeight = dataArray[i] / 2;
            this.canvasCtx.fillStyle = `rgb(${barHeight+100}, 50, 255)`;
            this.canvasCtx.fillRect(x, this.canvas.height - barHeight, barWidth, barHeight);
            x += barWidth + 1;
        }
        
        // 显示当前样本数
        this.canvasCtx.fillStyle = 'white';
        this.canvasCtx.font = '14px monospace';
        this.canvasCtx.fillText(`样本: ${this.currentSamples.length} | 缓冲: ${this.mfccBuffer.length}/32`, 10, 20);
    },

    renderSamples() {
        const grid = document.getElementById('sampleGrid');
        const workspace = document.getElementById('harvestWorkspace');
        grid.innerHTML = '';
        workspace.classList.remove('hidden');

        document.getElementById('sampleCount').innerText = this.currentSamples.length;

        this.currentSamples.forEach((sample, idx) => {
            const card = document.createElement('div');
            card.className = 'relative bg-gray-800 border border-gray-700 rounded-lg p-2 group hover:border-blue-500 transition cursor-pointer';
            card.innerHTML = `
                <div class="h-16 flex items-center justify-center bg-gray-900 rounded mb-2">
                    <i class="fas fa-wave-square text-blue-400"></i>
                </div>
                <div class="text-xs text-center text-gray-400">#${idx+1} (${sample.frames}帧)</div>
                <button class="absolute -top-2 -right-2 bg-red-600 rounded-full w-6 h-6 text-xs hidden group-hover:flex items-center justify-center" onclick="window.Harvester.removeSample(${idx})">
                    <i class="fas fa-times"></i>
                </button>
            `;
            grid.appendChild(card);
        });
    },

    removeSample(idx) {
        this.currentSamples.splice(idx, 1);
        this.renderSamples();
    },

    async saveSamples() {
        const tag = document.getElementById('tagSelect').value;
        if (this.currentSamples.length === 0) {
            alert('没有样本可保存');
            return;
        }

        console.log(`[Harvester] 开始保存 ${this.currentSamples.length} 个样本到 ${tag}`);

        const btn = document.getElementById('saveToDB');
        const originalText = btn.innerText;
        btn.innerText = '正在保存...';
        btn.disabled = true;

        try {
            const response = await fetch('/upload_mfcc', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    tag: tag,
                    samples: this.currentSamples.map(s => s.mfcc)
                })
            });
            
            const result = await response.json();
            console.log('[Harvester] 服务器响应:', result);
            
            if (result.success) {
                btn.innerText = `已保存 ${result.count} 个样本`;
                btn.classList.replace('bg-green-600', 'bg-blue-600');
                this.currentSamples = [];
                this.renderSamples();
                document.getElementById('harvestWorkspace').classList.add('hidden');
            } else {
                throw new Error(result.error || '保存失败');
            }
        } catch (err) {
            console.error('[Harvester] 保存失败:', err);
            btn.innerText = '保存失败';
            btn.classList.replace('bg-green-600', 'bg-red-600');
        }
        
        setTimeout(() => {
            btn.innerText = originalText;
            btn.classList.remove('bg-blue-600', 'bg-red-600');
            btn.classList.add('bg-green-600');
            btn.disabled = false;
        }, 2000);
    }
};

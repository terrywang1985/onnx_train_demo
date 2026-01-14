// sandbox.js - ONNX 模型推理（使用 Meyda 提取 MFCC）

window.Sandbox = {
    session: null,
    classes: ['arugen', 'others'],
    isListening: false,
    audioContext: null,
    analyzer: null,
    mfccBuffer: [],
    lastTriggerTime: 0,

    async init() {
        console.log('[Sandbox] 初始化...');
        await this.loadModel();
    },

    async loadModel() {
        const dropZone = document.getElementById('dropZone');
        
        try {
            console.log('[Sandbox] 检查模型文件...');
            const response = await fetch('/voice_model.onnx', { method: 'HEAD' });
            if (!response.ok) {
                console.log('[Sandbox] 模型文件不存在');
                dropZone.innerHTML = `
                    <i class="fas fa-exclamation-triangle text-4xl text-yellow-500 mb-4"></i>
                    <p class="text-yellow-400 font-bold">模型未找到</p>
                    <p class="text-xs text-gray-400 mt-2">请先在训练页面训练模型</p>
                    <button id="reloadModelBtn" class="mt-3 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded text-sm font-bold transition">🔄 重试</button>
                `;
                document.getElementById('reloadModelBtn').onclick = () => this.loadModel();
                return;
            }

            dropZone.innerHTML = `
                <i class="fas fa-spinner fa-spin text-4xl text-blue-500 mb-4"></i>
                <p class="text-blue-400">正在加载模型...</p>
            `;

            console.log('[Sandbox] 配置 ONNX Runtime...');
            ort.env.wasm.numThreads = 1;
            ort.env.wasm.simd = true;

            console.log('[Sandbox] 加载 ONNX 模型...');
            this.session = await ort.InferenceSession.create('/voice_model.onnx', {
                executionProviders: ['wasm'],
                graphOptimizationLevel: 'basic'
            });
            
            try {
                const classResponse = await fetch('/classes.txt');
                const classText = await classResponse.text();
                this.classes = classText.trim().split('\n');
            } catch (e) {
                this.classes = ['arugen', 'others'];
            }

            console.log('[Sandbox] 模型加载成功，类别:', this.classes);

            dropZone.innerHTML = `
                <i class="fas fa-check-circle text-4xl text-green-500 mb-4"></i>
                <p class="text-green-400 font-bold">模型已加载</p>
                <p class="text-xs text-gray-400 mt-2">类别: ${this.classes.join(', ')}</p>
                <button id="reloadModelBtn" class="mt-3 px-3 py-1 bg-gray-600 hover:bg-gray-500 rounded text-xs transition">🔄 重新加载</button>
                <button id="startBtn" class="mt-4 px-6 py-3 bg-blue-600 hover:bg-blue-700 rounded-lg font-bold transition">🎤 开始语音识别</button>
            `;

            document.getElementById('startBtn').onclick = () => this.startListening();
            document.getElementById('reloadModelBtn').onclick = () => this.loadModel();

        } catch (err) {
            console.error('[Sandbox] 加载模型失败:', err);
            dropZone.innerHTML = `
                <i class="fas fa-exclamation-circle text-4xl text-red-500 mb-4"></i>
                <p class="text-red-400 font-bold">加载失败</p>
                <p class="text-xs text-gray-400 mt-2">${err.message || err}</p>
                <button id="reloadModelBtn" class="mt-3 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded text-sm font-bold transition">🔄 重试</button>
            `;
            document.getElementById('reloadModelBtn').onclick = () => this.loadModel();
        }
    },

    async startListening() {
        if (this.isListening) {
            this.stopListening();
            return;
        }

        try {
            console.log('[Sandbox] 启动音频监听...');
            if (!this.audioContext) {
                this.audioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
            }
            if (this.audioContext.state === 'suspended') {
                await this.audioContext.resume();
            }

            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const source = this.audioContext.createMediaStreamSource(stream);
            
            this.stream = stream;
            this.isListening = true;
            this.mfccBuffer = [];

            document.getElementById('startBtn').innerHTML = '🔴 停止监听';
            document.getElementById('startBtn').classList.replace('bg-blue-600', 'bg-red-600');
            document.getElementById('scoreDisplay').classList.remove('opacity-50');

            const self = this;
            this.analyzer = Meyda.createMeydaAnalyzer({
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
            this.analyzer.start();
            console.log('[Sandbox] Meyda analyzer 已启动');
            
        } catch (err) {
            console.error('[Sandbox] 启动失败:', err);
            alert('启动失败: ' + err.message);
        }
    },

    onAudioFeatures(features) {
        if (!features || !features.mfcc) return;
        
        const rms = features.rms || 0;
        
        const scoreOthers = document.getElementById('scoreOthers');
        if (scoreOthers) {
            scoreOthers.innerText = `音量:${rms.toFixed(3)}`;
        }
        
        if (rms < 0.005) {
            if (this.mfccBuffer.length >= 20) {
                console.log(`[Sandbox] 静音检测，触发推理 (${this.mfccBuffer.length} 帧)`);
                this.runInference(this.mfccBuffer);
            }
            this.mfccBuffer = [];
            return;
        }

        this.mfccBuffer.push(features.mfcc);
        
        const scoreArugen = document.getElementById('scoreArugen');
        if (scoreArugen && this.mfccBuffer.length <= 32) {
            scoreArugen.innerText = `缓冲:${this.mfccBuffer.length}/32`;
        }
        
        if (this.mfccBuffer.length > 32) {
            this.mfccBuffer.shift();
            this.runInference(this.mfccBuffer);
        }
    },

    async runInference(buffer) {
        try {
            const flattened = new Float32Array(40 * 32);
            const frameCount = Math.min(buffer.length, 32);
        
            let sum = 0, count = 0;
            for (let col = 0; col < frameCount; col++) {
                for (let row = 0; row < 40; row++) {
                    sum += buffer[col][row];
                    count++;
                }
            }
            const mean = count > 0 ? sum / count : 0;
            
            let sqDiffSum = 0;
            for (let col = 0; col < frameCount; col++) {
                for (let row = 0; row < 40; row++) {
                    sqDiffSum += Math.pow(buffer[col][row] - mean, 2);
                }
            }
            const std = Math.sqrt(sqDiffSum / (count || 1)) + 1e-6;

            for (let col = 0; col < 32; col++) {
                for (let row = 0; row < 40; row++) {
                    if (col < frameCount) {
                        flattened[row * 32 + col] = (buffer[col][row] - mean) / std;
                    } else {
                        flattened[row * 32 + col] = 0;
                    }
                }
            }

            const tensor = new ort.Tensor('float32', flattened, [1, 1, 40, 32]);
            const output = await this.session.run({ input: tensor });
            const logits = Array.from(output.output.data);
            const probs = this.softmax(logits);

            console.log(`[Sandbox] 推理 (${frameCount}帧): arugen=${probs[0]?.toFixed(3)}, others=${probs[1]?.toFixed(3)}`);
            this.handleResult(probs);
        } catch (err) {
            console.error('[Sandbox] 推理错误:', err);
        }
    },

    softmax(logits) {
        const maxLogit = Math.max(...logits);
        const scores = logits.map(l => Math.exp(l - maxLogit));
        const sum = scores.reduce((a, b) => a + b);
        return scores.map(s => s / sum);
    },

    stopListening() {
        console.log('[Sandbox] 停止监听');
        this.isListening = false;
        
        if (this.analyzer) {
            this.analyzer.stop();
            this.analyzer = null;
        }
        if (this.stream) {
            this.stream.getTracks().forEach(t => t.stop());
        }
        
        document.getElementById('startBtn').innerHTML = '🎤 开始语音识别';
        document.getElementById('startBtn').classList.replace('bg-red-600', 'bg-blue-600');
    },

    handleResult(probs) {
        // probs[0] = 第一个类别（按字母排序，arugen）
        // probs[1] = 第二个类别（others）
        const sArugen = probs[0] || 0;
        const sOthers = probs[1] || 0;
        
        console.log(`[Sandbox] sArugen=${sArugen.toFixed(3)}, sOthers=${sOthers.toFixed(3)}`);

        document.getElementById('scoreArugen').innerText = sArugen.toFixed(2);
        document.getElementById('scoreOthers').innerText = sOthers.toFixed(2);
        
        document.getElementById('scoreArugen').className = 
            sArugen > 0.6 ? 'text-4xl font-mono text-blue-400' : 'text-4xl font-mono text-gray-500';
        document.getElementById('scoreOthers').className = 
            sOthers > 0.6 ? 'text-4xl font-mono text-red-400' : 'text-4xl font-mono text-gray-500';

        const now = Date.now();
        if (now - this.lastTriggerTime < 1500) {
            console.log('[Sandbox] 冷却中，跳过触发');
            return;
        }
        
        if (sArugen > 0.7 && sArugen > sOthers * 1.2) {
            console.log('[Sandbox] 🎯 触发成功！arugen=' + sArugen.toFixed(2));
            this.lastTriggerTime = now;
            this.triggerAction('SUCCESS');
        }
    },

    triggerAction(type) {
        const banner = document.getElementById('feedbackBanner');
        const text = document.getElementById('feedbackText');
        const stickman = document.querySelector('.stickman');
        const hadouken = document.getElementById('hadouken');

        if (!banner || !text) return;
        banner.classList.remove('hidden');

        if (type === 'SUCCESS') {
            text.innerText = '🔥 发招成功：阿鲁根！';
            text.className = 'text-blue-400 font-bold text-xl';
            if (stickman) stickman.classList.add('hadouken-active');
            if (hadouken) hadouken.classList.remove('hidden');

            setTimeout(() => {
                if (stickman) stickman.classList.remove('hadouken-active');
                if (hadouken) hadouken.classList.add('hidden');
                banner.classList.add('hidden');
            }, 1500);
        }
    },

    checkCalibratedModel() {}
};

// calibrate.js - Player Calibration Logic (3-shot adaptation)
// 加载底座模型的样本数据，添加玩家样本，重新训练

window.Calibrate = {
    recognizer: null,
    transferModel: null,
    metadata: null,
    shots: [],
    isRecording: false,
    canvas: null,
    canvasCtx: null,
    audioContext: null,
    analyser: null,
    modelReady: false,
    hasBaseExamples: false,

    async init() {
        this.canvas = document.getElementById('calibrateWaveform');
        if (this.canvas) {
            this.canvasCtx = this.canvas.getContext('2d');
        }

        const uploadArea = document.getElementById('calibrateModelStatus');
        const fileInput = document.getElementById('calibrateBaseUpload');

        if (uploadArea) {
            uploadArea.onclick = () => fileInput?.click();
        }
        if (fileInput) {
            fileInput.onchange = (e) => this.loadBaseModel(e.target.files[0]);
        }

        document.getElementById('shot1Btn').onclick = () => this.recordShot(0);
        document.getElementById('shot2Btn').onclick = () => this.recordShot(1);
        document.getElementById('shot3Btn').onclick = () => this.recordShot(2);
        document.getElementById('startTrainCalib').onclick = () => this.startIncrementalTraining();
    },

    async loadBaseModel(file) {
        if (!file) return;

        const statusEl = document.getElementById('calibrateModelStatus');
        statusEl.innerHTML = `
            <i class="fas fa-spinner fa-spin text-blue-500 text-2xl mb-2"></i>
            <p class="text-xs text-blue-400">正在加载底座模型...</p>
        `;

        try {
            const zip = await JSZip.loadAsync(file);

            // 读取元数据
            const metadataJson = await zip.file('metadata.json').async('string');
            this.metadata = JSON.parse(metadataJson);

            // 创建 speech-commands 识别器和迁移学习器
            this.recognizer = speechCommands.create('BROWSER_FFT');
            await this.recognizer.ensureModelLoaded();
            this.transferModel = this.recognizer.createTransfer('calibration-model');

            // 加载底座模型的样本数据
            const examplesFile = zip.file('examples.bin');
            if (examplesFile) {
                const examplesData = await examplesFile.async('arraybuffer');
                this.transferModel.loadExamples(examplesData);
                this.hasBaseExamples = true;

                const counts = this.transferModel.countExamples();
                console.log('加载底座样本:', counts);

                statusEl.innerHTML = `
                    <i class="fas fa-check-circle text-green-500 text-2xl mb-2"></i>
                    <p class="text-xs text-green-400">底座模型加载成功</p>
                    <p class="text-xs text-gray-500 mt-1">样本: ${JSON.stringify(counts)}</p>
                `;
            } else {
                // 旧版 ZIP 没有 examples.bin，提示重新导出
                statusEl.innerHTML = `
                    <i class="fas fa-exclamation-triangle text-yellow-500 text-2xl mb-2"></i>
                    <p class="text-xs text-yellow-400">底座模型缺少样本数据</p>
                    <p class="text-xs text-gray-500 mt-1">请在训练页面重新导出</p>
                `;
                return;
            }

            this.modelReady = true;
            this.enableSteps();
        } catch (err) {
            console.error('加载底座失败:', err);
            statusEl.innerHTML = `
                <i class="fas fa-exclamation-circle text-red-500 text-2xl mb-2"></i>
                <p class="text-xs text-red-400">加载失败: ${err.message}</p>
            `;
        }
    },

    enableSteps() {
        document.getElementById('shot1Btn').disabled = false;
        document.getElementById('step1Card').style.opacity = '1';
    },

    resetShot(index) {
        alert('重置需要刷新页面重新开始');
    },

    async recordShot(index) {
        if (this.isRecording || !this.modelReady) return;
        this.isRecording = true;

        const overlay = document.getElementById('recordingOverlay');
        const countdownEl = document.getElementById('countdown');
        const hintEl = document.getElementById('recordingHint');
        overlay.classList.remove('hidden');

        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

            if (!this.audioContext || this.audioContext.state === 'closed') {
                this.audioContext = new AudioContext({ sampleRate: 44100 });
            }

            this.startWaveform(stream);

            // 倒计时
            for (let i = 3; i > 0; i--) {
                countdownEl.innerText = i;
                hintEl.innerText = '准备好...';
                await new Promise((r) => setTimeout(r, 800));
            }

            countdownEl.innerText = 'GO';
            hintEl.innerText = '请呼喊：阿鲁根！';

            console.log(`开始录制样本 ${index + 1}...`);
            await this.transferModel.collectExample('arugen');

            this.shots[index] = true;
            console.log(`录制 ${index + 1} 完成`);

            const counts = this.transferModel.countExamples();
            console.log('当前样本统计:', counts);

            hintEl.innerText = '录制完成！';

            const btn = document.getElementById(`shot${index + 1}Btn`);
            btn.innerText = '✓ 已录制';
            btn.classList.remove('bg-blue-500', 'bg-purple-500', 'bg-pink-500');
            btn.classList.add('bg-green-600');
            btn.disabled = true;

            document.getElementById(`step${index + 1}Card`).querySelector('.reset-btn')?.classList.remove('hidden');

            if (index < 2) {
                const nextBtn = document.getElementById(`shot${index + 2}Btn`);
                nextBtn.disabled = false;
                document.getElementById(`step${index + 2}Card`).style.opacity = '1';
            } else {
                document.getElementById('calibrationConsole').classList.remove('hidden');
                document.getElementById('startTrainCalib').classList.remove('hidden');
            }

            stream.getTracks().forEach((t) => t.stop());
        } catch (err) {
            console.error('录制异常:', err);
            alert('录制失败: ' + err.message);
        } finally {
            this.isRecording = false;
            setTimeout(() => overlay.classList.add('hidden'), 800);
            this.stopWaveform();
        }
    },

    startWaveform(stream) {
        if (!this.audioContext || this.audioContext.state === 'closed') {
            this.audioContext = new AudioContext();
        }

        const source = this.audioContext.createMediaStreamSource(stream);
        this.analyser = this.audioContext.createAnalyser();
        source.connect(this.analyser);

        const draw = () => {
            if (!this.isRecording) return;
            requestAnimationFrame(draw);

            const data = new Uint8Array(this.analyser.frequencyBinCount);
            this.analyser.getByteTimeDomainData(data);

            this.canvasCtx.fillStyle = '#111827';
            this.canvasCtx.fillRect(0, 0, this.canvas.width, this.canvas.height);
            this.canvasCtx.lineWidth = 2;
            this.canvasCtx.strokeStyle = '#3b82f6';
            this.canvasCtx.beginPath();

            const sliceWidth = this.canvas.width / data.length;
            let x = 0;
            for (let i = 0; i < data.length; i++) {
                const v = data[i] / 128.0;
                const y = (v * this.canvas.height) / 2;
                if (i === 0) this.canvasCtx.moveTo(x, y);
                else this.canvasCtx.lineTo(x, y);
                x += sliceWidth;
            }
            this.canvasCtx.lineTo(this.canvas.width, this.canvas.height / 2);
            this.canvasCtx.stroke();
        };
        draw();
    },

    stopWaveform() {},

    async startIncrementalTraining() {
        const validShots = this.shots.filter((s) => s === true).length;

        if (validShots < 1) {
            alert('请至少录制一次"阿鲁根"');
            return;
        }

        document.getElementById('startTrainCalib').classList.add('hidden');
        const progressEl = document.getElementById('calibrationProgress');

        try {
            const exampleCounts = this.transferModel.countExamples();
            console.log('开始增量训练，样本统计:', exampleCounts);

            // 快速训练 15 轮，让模型适配玩家声音
            await this.transferModel.train({
                epochs: 15,
                learningRate: 0.001,
                callback: {
                    onEpochEnd: (epoch, logs) => {
                        const p = Math.floor(((epoch + 1) / 15) * 100);
                        const acc = logs.acc ? (logs.acc * 100).toFixed(0) : '--';
                        progressEl.innerText = `${p}% (精度: ${acc}%)`;
                    },
                },
            });

            progressEl.innerText = '校准完成！';
            progressEl.classList.add('text-green-400');

            // 传递校准后的模型到 Sandbox
            window.Sandbox.calibratedModel = {
                transferModel: this.transferModel,
                metadata: this.metadata,
            };

            console.log('校准完成');

            setTimeout(() => {
                window.showPage('sandbox');
            }, 1500);
        } catch (err) {
            console.error('校准训练失败:', err);
            alert('校准失败: ' + err.message);
            document.getElementById('startTrainCalib').classList.remove('hidden');
        }
    },
};

// lab.js - ONNX 训练控制

window.Lab = {
    async init() {
        document.getElementById('trainBtn').addEventListener('click', () => this.startTraining());
        this.refreshStats();
    },

    async refreshStats() {
        try {
            // 获取 MFCC 样本统计
            const response = await fetch('/mfcc_stats');
            const stats = await response.json();
            
            const container = document.getElementById('statsList');
            container.innerHTML = '';

            const labels = ['arugen', 'others'];
            labels.forEach(label => {
                const count = stats[label] || 0;
                const div = document.createElement('div');
                div.className = 'flex justify-between items-center p-3 bg-gray-700/50 rounded-lg';
                div.innerHTML = `
                    <span class="capitalize font-medium">${label}</span>
                    <span class="bg-gray-900 px-3 py-1 rounded-full text-blue-400 font-mono">${count}</span>
                `;
                container.appendChild(div);
            });

            // 检查是否可以训练（至少每类 5 个样本）
            const arugenCount = stats.arugen || 0;
            const othersCount = stats.others || 0;
            const trainBtn = document.getElementById('trainBtn');
            
            if (arugenCount >= 5 && othersCount >= 5) {
                trainBtn.disabled = false;
                trainBtn.classList.remove('opacity-50');
            } else {
                trainBtn.disabled = true;
                trainBtn.classList.add('opacity-50');
            }
        } catch (err) {
            console.error('获取统计失败:', err);
        }
    },

    async startTraining() {
        const btn = document.getElementById('trainBtn');
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-cog fa-spin"></i> 训练中...';

        document.getElementById('trainProgressContainer').classList.remove('hidden');
        document.getElementById('trainStepName').innerText = '正在训练 ONNX 模型...';

        try {
            const response = await fetch('/train', { method: 'POST' });
            const result = await response.json();

            if (result.success) {
                btn.innerHTML = '<i class="fas fa-check-circle"></i> 训练完成';
                document.getElementById('trainStepName').innerText = '训练完成！';
                document.getElementById('trainProgressBar').style.width = '100%';
                document.getElementById('exportAction').classList.remove('hidden');
                
                console.log('训练输出:', result.output);
            } else {
                throw new Error(result.error || '训练失败');
            }
        } catch (err) {
            console.error('训练失败:', err);
            alert('训练失败: ' + err.message);
            btn.disabled = false;
            btn.innerHTML = '<i class="fas fa-fire-alt"></i> 开始训练';
        }
    }
};

from flask import Flask, request, send_from_directory, jsonify
from flask_cors import CORS
import os
import mimetypes

# 添加 ONNX MIME 类型
mimetypes.add_type('application/octet-stream', '.onnx')

app = Flask(__name__, static_folder='.')
CORS(app)

# 静态文件服务
@app.route('/')
def index():
    return send_from_directory('.', 'index.html')

@app.route('/voice_model.onnx')
def serve_model():
    """专门服务 ONNX 模型文件"""
    return send_from_directory('.', 'voice_model.onnx', mimetype='application/octet-stream')

@app.route('/<path:path>')
def static_files(path):
    return send_from_directory('.', path)

# 上传 MFCC 特征（新方案）
@app.route('/upload_mfcc', methods=['POST'])
def upload_mfcc():
    import json
    import numpy as np
    
    try:
        data = request.get_json()
        tag = data.get('tag', 'others')
        samples = data.get('samples', [])
        
        if not samples:
            return jsonify({'success': False, 'error': 'No samples'})
        
        # 确保目录存在
        save_dir = os.path.join('mfcc_dataset', tag)
        os.makedirs(save_dir, exist_ok=True)
        
        # 保存每个样本为 .npy 文件
        import time
        timestamp = int(time.time() * 1000)
        saved = 0
        
        for i, mfcc in enumerate(samples):
            filename = f"{tag}_{timestamp}_{i}.npy"
            filepath = os.path.join(save_dir, filename)
            np.save(filepath, np.array(mfcc, dtype=np.float32))
            saved += 1
        
        return jsonify({'success': True, 'count': saved})
        
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})

# 获取 MFCC 样本统计
@app.route('/mfcc_stats')
def mfcc_stats():
    result = {}
    if os.path.exists('mfcc_dataset'):
        for tag in os.listdir('mfcc_dataset'):
            tag_path = os.path.join('mfcc_dataset', tag)
            if os.path.isdir(tag_path):
                count = len([f for f in os.listdir(tag_path) if f.endswith('.npy')])
                result[tag] = count
    return jsonify(result)

# 上传 WAV 文件（保留旧接口）
@app.route('/upload', methods=['POST'])
def upload():
    tag = request.form.get('tag', 'others')
    
    # 确保目录存在
    save_dir = os.path.join('dataset', tag)
    os.makedirs(save_dir, exist_ok=True)
    
    saved = []
    for key in request.files:
        file = request.files[key]
        if file.filename.endswith('.wav'):
            filepath = os.path.join(save_dir, file.filename)
            file.save(filepath)
            saved.append(file.filename)
    
    return jsonify({'success': True, 'saved': saved, 'count': len(saved)})

# 获取样本统计
@app.route('/stats')
def stats():
    result = {}
    if os.path.exists('dataset'):
        for tag in os.listdir('dataset'):
            tag_path = os.path.join('dataset', tag)
            if os.path.isdir(tag_path):
                count = len([f for f in os.listdir(tag_path) if f.endswith('.wav')])
                result[tag] = count
    return jsonify(result)

# 实时推理接口
@app.route('/predict', methods=['POST'])
def predict():
    import torch
    import numpy as np
    import io
    import wave
    
    try:
        # 获取音频数据
        audio_data = request.files.get('audio')
        if not audio_data:
            return jsonify({'error': 'No audio data'}), 400
        
        # 读取 WAV
        audio_bytes = audio_data.read()
        
        # 用 librosa 加载
        import librosa
        y, sr = librosa.load(io.BytesIO(audio_bytes), sr=16000)
        
        # 提取 MFCC（和训练一致）
        mfcc = librosa.feature.mfcc(
            y=y, sr=sr, n_mfcc=40, n_mels=40, 
            n_fft=512, hop_length=512,
            fmin=0, fmax=sr/2, norm='ortho'
        )
        mfcc = (mfcc - np.mean(mfcc)) / (np.std(mfcc) + 1e-6)
        
        # 填充/截断
        if mfcc.shape[1] < 32:
            mfcc = np.pad(mfcc, ((0, 0), (0, 32 - mfcc.shape[1])))
        else:
            mfcc = mfcc[:, :32]
        
        # ONNX 推理
        import onnxruntime as ort
        session = ort.InferenceSession('voice_model.onnx')
        input_data = mfcc.reshape(1, 1, 40, 32).astype(np.float32)
        outputs = session.run(None, {'input': input_data})
        logits = outputs[0][0]
        
        # Softmax
        exp_logits = np.exp(logits - np.max(logits))
        probs = exp_logits / exp_logits.sum()
        
        # 读取类别
        classes = ['arugen', 'others']
        if os.path.exists('classes.txt'):
            with open('classes.txt') as f:
                classes = f.read().strip().split('\n')
        
        result = {classes[i]: float(probs[i]) for i in range(len(classes))}
        return jsonify(result)
        
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/train', methods=['POST'])
def train_model():
    import subprocess
    import sys
    try:
        # 设置 UTF-8 编码避免 GBK 问题
        env = os.environ.copy()
        env['PYTHONIOENCODING'] = 'utf-8'
        
        result = subprocess.run(
            [sys.executable, 'train.py'], 
            capture_output=True, 
            text=True, 
            timeout=300,
            env=env,
            encoding='utf-8',
            errors='replace'
        )
        return jsonify({
            'success': result.returncode == 0,
            'output': result.stdout,
            'error': result.stderr
        })
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)})

if __name__ == '__main__':
    print("启动语音训练工具服务器...")
    print("访问地址: http://localhost:8000")
    app.run(host='0.0.0.0', port=8000, debug=True)

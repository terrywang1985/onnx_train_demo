// utils.js - Audio processing utilities

const Utils = {
    /**
     * Resamples an AudioBuffer to 44100Hz
     */
    async resampleAudioBuffer(audioBuffer, targetRate = 44100) {
        if (audioBuffer.sampleRate === targetRate) return audioBuffer;

        const offlineCtx = new OfflineAudioContext(
            audioBuffer.numberOfChannels,
            audioBuffer.duration * targetRate,
            targetRate
        );

        const source = offlineCtx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(offlineCtx.destination);
        source.start();

        return await offlineCtx.startRendering();
    },

    /**
     * Finds peaks in audio energy for slicing
     * @param {AudioBuffer} buffer 
     * @returns {Array} Array of peak indices (center of 1s windows)
     */
    detectPeaks(buffer, threshold = 0.05, minGapSeconds = 0.8) {
        const data = buffer.getChannelData(0);
        
        // --- 优化：自动归一化处理 ---
        let maxAmp = 0;
        for (let i = 0; i < data.length; i++) {
            const abs = Math.abs(data[i]);
            if (abs > maxAmp) maxAmp = abs;
        }
        
        const sr = buffer.sampleRate;
        const peaks = [];
        const windowSize = Math.floor(sr * 0.05); // 50ms window for RMS
        const minGapSamples = sr * minGapSeconds;

        let lastPeakIdx = -minGapSamples;

        for (let i = 0; i < data.length; i += windowSize) {
            // Calculate RMS
            let sumSquare = 0;
            const end = Math.min(i + windowSize, data.length);
            for (let j = i; j < end; j++) {
                // 使用归一化后的值进行计算
                const val = maxAmp > 0 ? data[j] / maxAmp : data[j];
                sumSquare += val * val;
            }
            const rms = Math.sqrt(sumSquare / (end - i));

            // 现在阈值 0.05 配合归一化会非常灵敏
            if (rms > threshold && (i - lastPeakIdx) > minGapSamples) {
                // Find local max around here to "center"
                let maxVal = -1;
                let centerIdx = i;
                const searchRange = Math.min(sr * 0.5, data.length - i);
                for (let k = i; k < i + searchRange; k++) {
                    if (Math.abs(data[k]) > maxVal) {
                        maxVal = Math.abs(data[k]);
                        centerIdx = k;
                    }
                }
                
                peaks.push(centerIdx);
                lastPeakIdx = centerIdx;
            }
        }
        
        return peaks;
    },
    
    /**
     * 静音模式：按固定间隔切分
     */
    sliceByInterval(buffer, intervalSeconds = 1) {
        const sr = buffer.sampleRate;
        const intervalSamples = sr * intervalSeconds;
        const peaks = [];
        
        for (let i = Math.floor(sr * 0.5); i < buffer.length - sr * 0.5; i += intervalSamples) {
            peaks.push(i);
        }
        
        return peaks;
    },

    /**
     * Slices 1 second around a center index, trimming silence
     */
    sliceOneSecond(buffer, centerIdx) {
        const sr = buffer.sampleRate;
        const sliceLen = sr; // 1 second
        const channelData = buffer.getChannelData(0);
        
        // 找到声音的起始和结束位置
        const searchRadius = Math.floor(sr * 0.5); // 前后各搜索 0.5 秒
        let start = Math.max(0, centerIdx - searchRadius);
        let end = Math.min(buffer.length, centerIdx + searchRadius);
        
        // 计算阈值（基于这段音频的最大振幅）
        let maxAmp = 0;
        for (let i = start; i < end; i++) {
            const abs = Math.abs(channelData[i]);
            if (abs > maxAmp) maxAmp = abs;
        }
        const threshold = maxAmp * 0.1; // 10% 的最大振幅作为阈值
        
        // 找到声音开始的位置
        let voiceStart = start;
        for (let i = start; i < end; i++) {
            if (Math.abs(channelData[i]) > threshold) {
                voiceStart = i;
                break;
            }
        }
        
        // 找到声音结束的位置
        let voiceEnd = end;
        for (let i = end - 1; i > voiceStart; i--) {
            if (Math.abs(channelData[i]) > threshold) {
                voiceEnd = i;
                break;
            }
        }
        
        // 提取有声音的部分
        const voiceLen = voiceEnd - voiceStart;
        const newBuffer = new AudioContext().createBuffer(1, sliceLen, sr);
        const newData = newBuffer.getChannelData(0);
        
        // 将声音居中放置，两边填充静音（0）
        const offset = Math.floor((sliceLen - voiceLen) / 2);
        for (let i = 0; i < voiceLen && i + offset < sliceLen; i++) {
            newData[i + offset] = channelData[voiceStart + i];
        }
        
        return newBuffer;
    },

    /**
     * Data Augmentation: Speed/Pitch Shift
     * @param {AudioBuffer} buffer 
     * @param {number} rate - 0.9 to 1.1 typically
     */
    async augmentBuffer(buffer, rate = 1.0) {
        const targetRate = buffer.sampleRate;
        const offlineCtx = new OfflineAudioContext(
            buffer.numberOfChannels,
            (buffer.duration / rate) * targetRate,
            targetRate
        );

        const source = offlineCtx.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = rate;
        source.connect(offlineCtx.destination);
        source.start();

        return await offlineCtx.startRendering();
    },

    /**
     * Play an AudioBuffer
     */
    playBuffer(buffer) {
        const ctx = new AudioContext();
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start();
    },

    /**
     * Convert AudioBuffer to WAV Blob
     */
    audioBufferToWav(buffer) {
        const numChannels = 1;
        const sampleRate = buffer.sampleRate;
        const format = 1; // PCM
        const bitDepth = 16;
        
        const data = buffer.getChannelData(0);
        const dataLength = data.length * (bitDepth / 8);
        const headerLength = 44;
        const totalLength = headerLength + dataLength;
        
        const arrayBuffer = new ArrayBuffer(totalLength);
        const view = new DataView(arrayBuffer);
        
        // WAV Header
        const writeString = (offset, string) => {
            for (let i = 0; i < string.length; i++) {
                view.setUint8(offset + i, string.charCodeAt(i));
            }
        };
        
        writeString(0, 'RIFF');
        view.setUint32(4, totalLength - 8, true);
        writeString(8, 'WAVE');
        writeString(12, 'fmt ');
        view.setUint32(16, 16, true); // fmt chunk size
        view.setUint16(20, format, true);
        view.setUint16(22, numChannels, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * numChannels * (bitDepth / 8), true);
        view.setUint16(32, numChannels * (bitDepth / 8), true);
        view.setUint16(34, bitDepth, true);
        writeString(36, 'data');
        view.setUint32(40, dataLength, true);
        
        // Write audio data
        let offset = 44;
        for (let i = 0; i < data.length; i++) {
            const sample = Math.max(-1, Math.min(1, data[i]));
            const intSample = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
            view.setInt16(offset, intSample, true);
            offset += 2;
        }
        
        return new Blob([arrayBuffer], { type: 'audio/wav' });
    }
};


window.Utils = Utils;
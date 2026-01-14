import torch
import torch.nn as nn
import torch.optim as optim
from torch.utils.data import Dataset, DataLoader, WeightedRandomSampler
import numpy as np
import os
import glob

# --- 1. CNN 模型 ---
class VoiceModel(nn.Module):
    def __init__(self, num_classes):
        super(VoiceModel, self).__init__()
        self.conv = nn.Sequential(
            nn.Conv2d(1, 16, kernel_size=3, stride=1, padding=1),
            nn.BatchNorm2d(16),
            nn.ReLU(),
            nn.MaxPool2d(2),
            nn.Conv2d(16, 32, kernel_size=3, stride=1, padding=1),
            nn.BatchNorm2d(32),
            nn.ReLU(),
            nn.MaxPool2d(2)
        )
        self.fc = nn.Sequential(
            nn.Flatten(),
            nn.Linear(32 * 10 * 8, 128),
            nn.ReLU(),
            nn.Dropout(0.3),
            nn.Linear(128, num_classes)
        )

    def forward(self, x):
        return self.fc(self.conv(x))

# --- 2. MFCC 数据集（直接读取浏览器提取的特征）---
class MFCCDataset(Dataset):
    def __init__(self, root_dir):
        self.samples = []
        self.classes = sorted([d for d in os.listdir(root_dir) if os.path.isdir(os.path.join(root_dir, d))])
        print(f"检测到类别: {self.classes}")
        
        for idx, cls_name in enumerate(self.classes):
            cls_path = os.path.join(root_dir, cls_name)
            for f in os.listdir(cls_path):
                if f.endswith('.npy'):
                    self.samples.append((os.path.join(cls_path, f), idx))
        
        print(f"总样本数: {len(self.samples)}")

    def __len__(self): 
        return len(self.samples)

    def __getitem__(self, idx):
        path, label = self.samples[idx]
        # 直接加载浏览器提取的 MFCC 特征
        mfcc = np.load(path)
        
        # 数据增强：轻微噪声
        if np.random.random() > 0.5:
            noise = np.random.normal(0, 0.1, mfcc.shape)
            mfcc = mfcc + noise
        
        # 重塑为 [1, 40, 32]
        mfcc = mfcc.reshape(40, 32)
        
        return torch.FloatTensor(mfcc).unsqueeze(0), label

# --- 3. 训练 ---
def train():
    # 使用 MFCC 数据集
    if not os.path.exists('mfcc_dataset'):
        print("错误：mfcc_dataset 文件夹不存在！")
        print("请先在网页上录制样本")
        return
    
    dataset = MFCCDataset('mfcc_dataset')
    
    if len(dataset) == 0:
        print("错误：没有找到样本！")
        return
    
    if len(dataset.classes) < 2:
        print("错误：至少需要 2 个类别！")
        return
    
    # 类别平衡
    target_list = [t for _, t in dataset.samples]
    class_count = [target_list.count(i) for i in range(len(dataset.classes))]
    print(f"各类别样本数: {dict(zip(dataset.classes, class_count))}")
    
    class_weights = 1. / torch.tensor(class_count, dtype=torch.float)
    samples_weights = class_weights[target_list]
    sampler = WeightedRandomSampler(weights=samples_weights, num_samples=len(samples_weights), replacement=True)
    
    loader = DataLoader(dataset, batch_size=16, sampler=sampler)
    
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"使用设备: {device}")
    
    model = VoiceModel(len(dataset.classes)).to(device)
    optimizer = optim.Adam(model.parameters(), lr=0.001)
    criterion = nn.CrossEntropyLoss()

    print("开始训练...")
    model.train()
    for epoch in range(100):
        total_loss = 0
        correct = 0
        total = 0
        for data, target in loader:
            data, target = data.to(device), target.to(device)
            optimizer.zero_grad()
            output = model(data)
            loss = criterion(output, target)
            loss.backward()
            optimizer.step()
            total_loss += loss.item()
            
            _, predicted = output.max(1)
            total += target.size(0)
            correct += predicted.eq(target).sum().item()
            
        acc = 100. * correct / total
        avg_loss = total_loss / len(loader)
        if (epoch + 1) % 10 == 0:
            print(f"Epoch {epoch+1}/100, Loss: {avg_loss:.4f}, Acc: {acc:.1f}%")
    
    print(f"最终: Loss={avg_loss:.4f}, Acc={acc:.1f}%")

    # 导出 ONNX（和 explorer_model 一样的方式）
    print("导出 ONNX 模型...")
    model.eval()
    model = model.cpu()
    dummy_input = torch.randn(1, 1, 40, 32)
    
    import onnx
    
    torch.onnx.export(
        model, 
        dummy_input, 
        "voice_model_temp.onnx",
        export_params=True,
        opset_version=18,
        input_names=['input'],
        output_names=['output'],
        do_constant_folding=True
    )
    
    # 合并为单文件
    onnx_model = onnx.load("voice_model_temp.onnx")
    try:
        from onnx.external_data_helper import load_external_data_for_model
        load_external_data_for_model(onnx_model, ".")
    except:
        pass
    onnx.save_model(onnx_model, "voice_model.onnx", save_as_external_data=False)
    
    # 清理临时文件
    for f in glob.glob("voice_model_temp.onnx*"):
        os.remove(f)
    
    # 保存类别映射
    with open("classes.txt", "w") as f:
        f.write("\n".join(dataset.classes))
    
    print("训练完成! 模型: voice_model.onnx")
    print("类别:", dataset.classes)

if __name__ == "__main__":
    train()

@echo off
echo 启动语音训练工具服务器...
echo 访问地址: http://localhost:8000
echo 按 Ctrl+C 停止服务器
echo.
call venv\Scripts\activate
start http://localhost:8000
python server.py

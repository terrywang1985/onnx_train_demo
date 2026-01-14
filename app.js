// app.js - Main Application Controller

async function initApp() {
    console.log("Initializing App...");
    await window.db.init();
    
    // Initialize Pages
    window.Harvester.init();
    window.Lab.init();
    window.Calibrate.init();
    window.Sandbox.init();

    // Default Page
    showPage('harvester');
}

function showPage(pageId) {
    // Memory cleanup: stop listening when moving away from sandbox
    if (window.Sandbox && window.Sandbox.isListening && pageId !== 'sandbox') {
        if (window.Sandbox.recognizer) window.Sandbox.recognizer.stopListening();
        window.Sandbox.isListening = false;
    }

    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.getElementById(pageId).classList.add('active');

    // Update Nav UI
    document.querySelectorAll('.nav-link').forEach(link => {
        link.classList.remove('text-blue-400', 'border-b-2', 'border-blue-400');
        link.classList.add('text-gray-400');
    });
    
    const activeLink = Array.from(document.querySelectorAll('.nav-link')).find(l => 
        l.getAttribute('onclick').includes(pageId)
    );
    if (activeLink) {
        activeLink.classList.remove('text-gray-400');
        activeLink.classList.add('text-blue-400', 'border-b-2', 'border-blue-400');
    }

    // Trigger page specific onShow
    if (pageId === 'lab') window.Lab.refreshStats();
    if (pageId === 'sandbox') window.Sandbox.checkCalibratedModel();
}

window.showPage = showPage;
window.onload = initApp;

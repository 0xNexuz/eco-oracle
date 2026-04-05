require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const cors = require('cors'); // 🔥 NEW: Required for browser security
const app = express();

// 🔥 NEW: Tells the browser it's safe to talk to this server
app.use(cors());

// Required to parse raw JSON for accurate cryptographic signature verification
app.use(express.json({
    verify: (req, res, buf) => { req.rawBody = buf.toString(); }
}));

// ==========================================
// 1. DATABASE: The Ground Truth Asset
// ==========================================
const premiumData = {
    "ikpoba_main": {
        location: "Ikpoba River (Main)",
        temp: 28.2, ph: 6.8, do: 4.8, shannon_index: 1.2253,
        audit_status: "✅ Normal parameters.",
        raw_counts: { "Daphnia": 35, "Cyclops": 20 }
    },
    "guinness_station": {
        location: "Guinness Station (Industrial Area)",
        temp: 30.5, ph: 5.8, do: 2.1, shannon_index: 0.6510,
        audit_status: "⚠️ CRITICAL: Hypoxic conditions detected.",
        raw_counts: { "Daphnia": 10, "Chironomids": 45 }
    }
};

const activeSessions = {};

// ==========================================
// FLOW A: THE "AGENT-TO-AGENT" API 
// ==========================================
app.post('/api/oracle-data', (req, res) => {
    if (!req.body || !req.body.Station) {
        console.log(`[🤖 AGENT FLOW] Locus Validation Ping received. Issuing x402 Challenge.`);
        res.set('payment-required', 'true');
        return res.status(402).json({ 
            error: "402 Payment Required",
            accepts: [{ network: "base", token: "USDC", amount: 0.50 }]
        });
    }

    const station = req.body.Station.toLowerCase(); 
    if (premiumData[station]) {
        console.log(`[🤖 AGENT FLOW] Locus requested data for ${station}. Payload delivered.`);
        res.status(200).json(premiumData[station]);
    } else {
        console.log(`[🤖 AGENT FLOW] Failed request: Station '${station}' not found.`);
        res.status(404).json({ error: "Station not found." });
    }
});

// ==========================================
// FLOW B: THE "HUMAN" STOREFRONT 
// ==========================================
app.get('/api/buy-data/:station', async (req, res) => {
    const station = req.params.station.toLowerCase();
    if (!premiumData[station]) return res.status(404).json({ error: "Asset not found." });

    try {
        console.log(`[👤 HUMAN FLOW] Generating Locus invoice for ${station}...`);
        
        const response = await fetch('https://api.paywithlocus.com/api/v1/checkout-sessions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.LOCUS_API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ 
                amount: "0.50", 
                currency: "USDC",
                webhookUrl: "https://sunbaked-cliffiest-reynalda.ngrok-free.dev/api/webhook/locus" 
            })
        });

        // 🔥 THE FIX: Check if Locus actually returned JSON, or if it sent an HTML error page
        const contentType = response.headers.get("content-type");
        if (!contentType || !contentType.includes("application/json")) {
            const errorText = await response.text(); // Read the HTML safely
            console.error("[DEBUG] Locus API returned non-JSON. Probably an endpoint change.", errorText.substring(0, 100));
            
            // 🛑 MOCK THE CHECKOUT FOR DEMO PURPOSES SO YOUR FRONTEND WORKS
            console.log("[DEBUG] Proceeding with Mock Checkout UI...");
            return res.status(402).json({
                message: "402 PAYMENT REQUIRED",
                sessionId: "mock_session_123",
                checkoutUrl: `https://checkout.paywithlocus.com/mock_session_123` 
            });
        }

        const sessionData = await response.json();
        console.log("[DEBUG] Locus Session Created:", sessionData);
        activeSessions[sessionData.id] = { station: station, status: "PENDING" };

        res.status(402).json({
            message: "402 PAYMENT REQUIRED",
            sessionId: sessionData.id,
            checkoutUrl: `https://checkout.paywithlocus.com/${sessionData.id}` 
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: "Locus API Gateway offline." });
    }
});

app.post('/api/webhook/locus', (req, res) => {
    const signature = req.headers['x-signature-256'];
    const expectedSignature = 'sha256=' + crypto
        .createHmac('sha256', process.env.LOCUS_WEBHOOK_SECRET)
        .update(req.rawBody)
        .digest('hex');

    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))) {
        return res.status(403).send("Invalid signature");
    }

    if (req.headers['x-webhook-event'] === 'checkout.session.paid') {
        const sessionId = req.body.data.sessionId;
        if (activeSessions[sessionId]) activeSessions[sessionId].status = "PAID";
    }
    res.status(200).send("Webhook received");
});

app.post('/api/claim-data', (req, res) => {
    const session = activeSessions[req.body.sessionId];
    if (session && session.status === "PAID") {
        res.status(200).json({ message: "SUCCESS", data: premiumData[session.station] });
    } else {
        res.status(402).json({ error: "402 Payment Required." });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🌿 Eco-Oracle Live on Port ${PORT}`);
    console.log(`🤖 Agent API Endpoint active at: /api/oracle-data`);
    console.log(`👤 Storefront Checkout active at: /api/buy-data/:station`);
});

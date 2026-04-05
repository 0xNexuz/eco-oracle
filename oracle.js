require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const app = express();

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
// FLOW A: THE "AGENT-TO-AGENT" API (Locus Dashboard)
// ==========================================

app.post('/api/oracle-data', (req, res) => {
    // 1. Handle Locus's validation ping and issue the x402 Pricing Challenge
    if (!req.body || !req.body.Station) {
        console.log(`[🤖 AGENT FLOW] Locus Validation Ping received. Issuing x402 Challenge.`);
        
        // 🔥 THE FIX: Tell Locus a payment is required in the headers
        res.set('payment-required', 'true');
        
        // 🔥 THE FIX: Tell Locus exactly what to charge the buying agent
        return res.status(402).json({ 
            error: "402 Payment Required",
            accepts: [
                {
                    network: "base", // Locus runs heavily on Base/Polygon
                    token: "USDC",
                    amount: 0.50     // Price of your Ikpoba River Data
                }
            ]
        });
    }

    // 2. Handle actual data requests once Locus verifies payment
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
// FLOW B: THE "HUMAN" STOREFRONT (index.html)
// ==========================================

// Step 1: Human clicks "Buy Data" -> Oracle creates Locus Checkout Session
app.get('/api/buy-data/:station', async (req, res) => {
    const station = req.params.station.toLowerCase();
    if (!premiumData[station]) return res.status(404).json({ error: "Asset not found." });

    try {
        const response = await fetch('https://api.paywithlocus.com/api/v1/checkout-sessions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.LOCUS_API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ amount: "0.50", currency: "USDC" })
        });

        const sessionData = await response.json();
        activeSessions[sessionData.id] = { station: station, status: "PENDING" };

        res.status(402).json({
            message: "402 PAYMENT REQUIRED",
            sessionId: sessionData.id,
            checkoutUrl: `https://checkout.paywithlocus.com/${sessionData.id}`
        });
    } catch (error) {
        res.status(500).json({ error: "Locus API Gateway offline." });
    }
});

// Step 2: The Webhook Listener (Locus tells us when human payment settles)
app.post('/api/webhook/locus', (req, res) => {
    const signature = req.headers['x-signature-256'];
    const event = req.headers['x-webhook-event'];
    
    // Cryptographic verification
    const expectedSignature = 'sha256=' + crypto
        .createHmac('sha256', process.env.LOCUS_WEBHOOK_SECRET)
        .update(req.rawBody)
        .digest('hex');

    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))) {
        console.log("⚠️ SECURITY BREACH: Invalid webhook signature.");
        return res.status(403).send("Invalid signature");
    }

    if (event === 'checkout.session.paid') {
        const sessionId = req.body.data.sessionId;
        const txHash = req.body.data.paymentTxHash;
        
        if (activeSessions[sessionId]) {
            activeSessions[sessionId].status = "PAID";
            activeSessions[sessionId].txHash = txHash;
            console.log(`[👤 HUMAN FLOW] ✅ Payment settled for ${sessionId}. TxHash: ${txHash}`);
        }
    }
    res.status(200).send("Webhook received");
});

// Step 3: Human claims the data via the frontend
app.post('/api/claim-data', (req, res) => {
    const { sessionId } = req.body;
    const session = activeSessions[sessionId];

    if (session && session.status === "PAID") {
        res.status(200).json({
            message: "TRANSACTION SUCCESSFUL. Asset Unlocked.",
            txHash: session.txHash,
            data: premiumData[session.station]
        });
    } else {
        res.status(402).json({ error: "402 Payment Required. Transaction not settled." });
    }
});

// ==========================================
// SERVER INITIALIZATION
// ==========================================
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🌿 Eco-Oracle Live on Port ${PORT}`);
    console.log(`🤖 Agent API Endpoint active at: /api/oracle-data`);
    console.log(`👤 Storefront Checkout active at: /api/buy-data/:station`);
});
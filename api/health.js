module.exports = function handler(req, res) {
  if (req.method === "OPTIONS") return res.status(204).end();
  const hasKey = Boolean(
    process.env.GEMINI_API_KEY ||
      process.env.GEMINI_API_KEY_1 ||
      process.env.GOOGLE_API_KEY
  );
  res.status(200).json({
    status: "healthy",
    langgraph_workflow_active: true,
    gemini_api_configured: hasKey,
    total_domains: 5,
    runtime: "vercel-serverless",
  });
};

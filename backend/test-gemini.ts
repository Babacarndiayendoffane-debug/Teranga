import "dotenv/config";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

const response = await ai.models.generateContent({
  model: "gemini-3.6-flash",
  contents: "Réponds uniquement : TERANGA GEMINI OK",
});

console.log(response.text);

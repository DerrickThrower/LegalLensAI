import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { startAnalysis, openSettings } from '../../services/analysisClient';
import { hasApiKey } from '../../storage/settings';

const PHASE_LABELS = {
  extracting: 'Collecting document text…',
  chunking: 'Segmenting document…',
  starting: 'Starting analysis agent…',
  scanning: 'Scanning sections…',
  reading: 'Reading sections…',
  fetching: 'Fetching a linked policy…',
  analyzing: 'Recording findings…',
  finalizing: 'Writing final report…',
};

const Analyzer = () => {
  const navigate = useNavigate();
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [apiKeyReady, setApiKeyReady] = useState(true);
  const [progress, setProgress] = useState(null);

  useEffect(() => {
    hasApiKey().then(setApiKeyReady).catch(() => setApiKeyReady(false));
  }, []);

  const runAnalysis = async (payload) => {
    setIsLoading(true);
    setError('');
    setProgress({ phase: 'extracting', detail: 'Starting…' });

    try {
      const report = await startAnalysis(payload, {
        onProgress: (p) => setProgress(p),
      });
      navigate('/results', { state: { report } });
    } catch (err) {
      setError(err.message);
      if (err.code === 'NO_API_KEY') setApiKeyReady(false);
    } finally {
      setIsLoading(false);
      setProgress(null);
    }
  };

  const handleAnalyzePage = () => runAnalysis({ mode: 'page' });

  const handleAnalyzeText = () => {
    if (!inputText.trim()) {
      setError('Please paste some text to analyze.');
      return;
    }
    runAnalysis({ mode: 'text', text: inputText });
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-gray-100 p-6">
      <div className="bg-white shadow-xl rounded-lg p-6 max-w-md w-full">
        <h1 className="text-2xl font-bold text-center text-blue-600 mb-2">Analyze Terms of Service</h1>
        <p className="text-gray-600 text-center text-sm mb-4">
          Analyze the page you're on, or paste the text yourself
        </p>

        {!apiKeyReady && (
          <div className="mb-4 bg-yellow-100 border-l-4 border-yellow-500 p-3 text-sm">
            <p className="text-yellow-700 mb-2">
              <strong>API key needed.</strong> Add your Gemini API key in the extension settings.
            </p>
            <button onClick={openSettings} className="text-blue-600 font-semibold hover:text-blue-800">
              Open settings →
            </button>
          </div>
        )}

        {isLoading ? (
          <div className="mb-4 p-4 bg-blue-50 border border-blue-200 rounded-lg">
            <div className="flex items-center mb-2">
              <div className="animate-spin h-4 w-4 border-2 border-blue-600 border-t-transparent rounded-full mr-2"></div>
              <span className="text-blue-700 font-semibold text-sm">
                {PHASE_LABELS[progress?.phase] || 'Analyzing…'}
              </span>
            </div>
            {progress?.detail && (
              <p className="text-blue-600 text-xs truncate">{progress.detail}</p>
            )}
          </div>
        ) : (
          <>
            <button
              onClick={handleAnalyzePage}
              disabled={!apiKeyReady}
              className={`w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 px-6 rounded-lg transition duration-200 mb-4 ${
                !apiKeyReady ? 'opacity-50 cursor-not-allowed' : ''
              }`}
            >
              Analyze current page
            </button>

            <div className="flex items-center mb-4">
              <div className="flex-1 border-t border-gray-200"></div>
              <span className="px-3 text-gray-400 text-xs">or paste text</span>
              <div className="flex-1 border-t border-gray-200"></div>
            </div>

            <textarea
              className="w-full h-24 p-3 border border-gray-300 rounded-lg resize-none text-sm mb-3"
              placeholder="Paste terms of service text here…"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
            ></textarea>

            <button
              onClick={handleAnalyzeText}
              disabled={!apiKeyReady || !inputText.trim()}
              className={`w-full bg-gray-700 hover:bg-gray-800 text-white font-bold py-2 px-6 rounded-lg transition duration-200 ${
                !apiKeyReady || !inputText.trim() ? 'opacity-50 cursor-not-allowed' : ''
              }`}
            >
              Analyze pasted text
            </button>
          </>
        )}

        {error && (
          <div className="mt-4 text-red-600 text-sm p-2 bg-red-50 border border-red-200 rounded">
            {error}
          </div>
        )}

        <div className="mt-4 flex justify-between items-center text-sm">
          <button onClick={() => navigate('/')} className="text-blue-600 hover:text-blue-800">
            ← Back
          </button>
          <button onClick={openSettings} className="text-gray-500 hover:text-gray-700">
            Settings
          </button>
        </div>
      </div>
    </div>
  );
};

export default Analyzer;

import { useState, useEffect } from 'react';
import {
  PublicKey,
  PrivateKey,
  Mina,
  fetchAccount,
} from 'o1js';
import { WelfareLottery, TicketStruct } from '../../contracts/src/WelfareLottery.js';

export default function Home() {
  const [lottery, setLottery] = useState<WelfareLottery | null>(null);
  const [account, setAccount] = useState<PublicKey | null>(null);
  const [prizePool, setPrizePool] = useState<string>('0');
  const [selectedNumbers, setSelectedNumbers] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [currentDraw, setCurrentDraw] = useState<string>('1');
  const [lastDrawTime, setLastDrawTime] = useState<string>('');
  const [teamReward, setTeamReward] = useState<string>('0');
  const [isAdmin, setIsAdmin] = useState<boolean>(false);

  useEffect(() => {
    (async () => {
      try {
        const Network = Mina.Network('https://proxy.berkeley.minaexplorer.com/graphql');
        Mina.setActiveInstance(Network);

        // 替换为实际的合约地址
        const zkAppAddress = PublicKey.fromBase58('B62qkYa1o6Mj6uTTjDQCob7FYZuqDcyQGg8ZZyPbQ7o6qAk2qyMHT');
        const zkApp = new WelfareLottery(zkAppAddress);
        setLottery(zkApp);

        // 编译合约
        console.log('编译合约中...');
        await WelfareLottery.compile();
        console.log('合约编译完成');

        // 获取合约状态
        try {
          await fetchAccount({ publicKey: zkAppAddress });
          
          const pool = await zkApp.getPrizePool();
          setPrizePool((Number(pool.toString()) / 1e9).toFixed(2));

          const drawNumber = await zkApp.getCurrentDrawNumber();
          setCurrentDraw(drawNumber.toString());

          const lastDraw = await zkApp.getLastDrawTime();
          const lastDrawDate = new Date(Number(lastDraw.toString()));
          setLastDrawTime(lastDrawDate.toLocaleString());

          const reward = await zkApp.getTeamReward();
          setTeamReward((Number(reward.toString()) / 1e9).toFixed(2));
        } catch (err) {
          console.error('获取合约状态失败:', err);
          setError('获取合约状态失败，可能合约尚未部署');
        }
      } catch (err) {
        console.error('初始化失败:', err);
        setError('初始化失败: ' + (err as Error).message);
      }
    })();
  }, []);

  // 检查是否是管理员
  useEffect(() => {
    if (lottery && account) {
      (async () => {
        try {
          const adminAddress = await lottery.getAdmin();
          setIsAdmin(adminAddress.toBase58() === account.toBase58());
        } catch {
          console.log('无法获取管理员信息');
        }
      })();
    }
  }, [lottery, account]);

  // 连接钱包
  async function connectWallet() {
    try {
      const mina = (window as any).mina;
      if (!mina) {
        throw new Error('请安装 Auro 钱包');
      }
      const accounts = await mina.requestAccounts();
      const publicKey = PublicKey.fromBase58(accounts[0]);
      setAccount(publicKey);
      setError('钱包连接成功');
    } catch (err) {
      setError('连接钱包失败: ' + (err as Error).message);
    }
  }

  // 选择号码
  function selectNumber(num: number) {
    if (selectedNumbers.includes(num)) {
      setSelectedNumbers(selectedNumbers.filter((n) => n !== num));
    } else if (selectedNumbers.length < 6) {
      setSelectedNumbers([...selectedNumbers, num]);
    }
  }

  // 购买彩票
  async function buyTicket() {
    if (!lottery || !account || selectedNumbers.length !== 6) {
      setError('请确保钱包已连接并选择6个号码');
      return;
    }

    setLoading(true);
    setError('');

    try {
      // 创建彩票
      const privateKey = PrivateKey.random();
      const ticket = TicketStruct.create(account, selectedNumbers, privateKey);
      
      const tx = await Mina.transaction(account, async () => {
        await lottery.buyTicket(ticket);
      });
      
      await tx.prove();
      const mina = (window as any).mina;
      const result = await mina.sendTransaction({ 
        transaction: tx.toJSON(),
        feePayer: {
          fee: '100000000', // 0.1 MINA
          memo: '购买彩票'
        }
      });

      if (result && result.hash) {
        setSelectedNumbers([]);
        setError('购买成功！交易哈希: ' + result.hash);
        
        // 延迟更新状态
        setTimeout(async () => {
          try {
            if (lottery) {
              const pool = await lottery.getPrizePool();
              setPrizePool((Number(pool.toString()) / 1e9).toFixed(2));
            }
          } catch (err) {
            console.error('更新状态失败:', err);
          }
        }, 10000);
      }
    } catch (err) {
      setError('购买失败: ' + (err as Error).message);
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  // 开奖 (管理员功能)
  async function drawLottery() {
    if (!lottery || !account || !isAdmin) {
      setError('只有管理员可以执行开奖');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const tx = await Mina.transaction(account, async () => {
        await lottery.draw();
      });
      
      await tx.prove();
      const mina = (window as any).mina;
      const result = await mina.sendTransaction({ 
        transaction: tx.toJSON(),
        feePayer: {
          fee: '100000000', // 0.1 MINA
          memo: '执行开奖'
        }
      });

      if (result && result.hash) {
        setError('开奖成功！交易哈希: ' + result.hash);
        
        // 延迟更新状态
        setTimeout(async () => {
          try {
            if (lottery) {
              const drawNumber = await lottery.getCurrentDrawNumber();
              setCurrentDraw(drawNumber.toString());
              
              const lastDraw = await lottery.getLastDrawTime();
              const lastDrawDate = new Date(Number(lastDraw.toString()));
              setLastDrawTime(lastDrawDate.toLocaleString());
            }
          } catch (err) {
            console.error('更新状态失败:', err);
          }
        }, 10000);
      }
    } catch (err) {
      setError('开奖失败: ' + (err as Error).message);
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  // 计算下次开奖时间
  function getNextDrawTime(): string {
    if (!lastDrawTime || lastDrawTime === '未开奖') return '未知';
    try {
      const lastDraw = new Date(lastDrawTime);
      const nextDraw = new Date(lastDraw.getTime() + 7 * 24 * 60 * 60 * 1000);
      return nextDraw.toLocaleString();
    } catch {
      return '未知';
    }
  }

  // 清除选择
  function clearSelection() {
    setSelectedNumbers([]);
  }

  // 随机选号
  function randomSelect() {
    const numbers: number[] = [];
    while (numbers.length < 6) {
      const num = Math.floor(Math.random() * 49) + 1;
      if (!numbers.includes(num)) {
        numbers.push(num);
      }
    }
    setSelectedNumbers(numbers.sort((a, b) => a - b));
  }

  return (
    <div className="container mx-auto px-4 py-8 max-w-4xl">
      <div className="text-center mb-8">
        <h1 className="text-5xl font-bold text-blue-600 mb-4">Mina 福利彩票</h1>
        <p className="text-lg text-gray-600">基于零知识证明的透明彩票系统</p>
        <p className="text-sm text-gray-500 mt-2">
          每周开奖 • 总奖金池15%分配 • 零知识证明保护隐私
        </p>
      </div>

      {!account ? (
        <div className="text-center">
          <button
            onClick={connectWallet}
            className="bg-blue-500 hover:bg-blue-600 text-white px-8 py-3 rounded-lg text-lg font-semibold transition-colors"
          >
            连接钱包
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          {/* 用户信息 */}
          <div className="bg-blue-50 p-4 rounded-lg border border-blue-200">
            <p className="text-sm text-blue-800">
              已连接钱包: {account.toBase58().slice(0, 8)}...{account.toBase58().slice(-8)}
              {isAdmin && <span className="ml-2 px-2 py-1 bg-yellow-500 text-white text-xs rounded">管理员</span>}
            </p>
          </div>

          {/* 彩票信息 */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-gradient-to-r from-purple-500 to-pink-500 text-white p-6 rounded-lg">
              <h3 className="text-xl font-bold mb-2">当前奖金池</h3>
              <p className="text-3xl font-bold">{prizePool} MINA</p>
              <p className="text-sm opacity-80">基金会初始投入100万MINA</p>
            </div>
            <div className="bg-gradient-to-r from-green-500 to-blue-500 text-white p-6 rounded-lg">
              <h3 className="text-xl font-bold mb-2">当前期号</h3>
              <p className="text-3xl font-bold">第 {currentDraw} 期</p>
              <p className="text-sm opacity-80">每期分配奖金池15%</p>
            </div>
            <div className="bg-gradient-to-r from-orange-500 to-red-500 text-white p-6 rounded-lg">
              <h3 className="text-xl font-bold mb-2">下次开奖</h3>
              <p className="text-sm">{getNextDrawTime()}</p>
              <p className="text-xs opacity-80">每周开奖一次</p>
            </div>
          </div>

          {/* 奖项说明 */}
          <div className="bg-gray-50 p-6 rounded-lg">
            <h3 className="text-xl font-bold mb-4">奖项设置</h3>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
              <div className="bg-white p-3 rounded border-l-4 border-red-500">
                <div className="font-bold text-red-600">一等奖</div>
                <div>6个号码匹配</div>
                <div className="text-red-600">奖金的30%</div>
              </div>
              <div className="bg-white p-3 rounded border-l-4 border-orange-500">
                <div className="font-bold text-orange-600">二等奖</div>
                <div>5个号码匹配</div>
                <div className="text-orange-600">奖金的20%</div>
              </div>
              <div className="bg-white p-3 rounded border-l-4 border-yellow-500">
                <div className="font-bold text-yellow-600">三等奖</div>
                <div>4个号码匹配</div>
                <div className="text-yellow-600">1000 MINA</div>
              </div>
              <div className="bg-white p-3 rounded border-l-4 border-green-500">
                <div className="font-bold text-green-600">四等奖</div>
                <div>3个号码匹配</div>
                <div className="text-green-600">200 MINA</div>
              </div>
              <div className="bg-white p-3 rounded border-l-4 border-blue-500">
                <div className="font-bold text-blue-600">五等奖</div>
                <div>2个号码匹配</div>
                <div className="text-blue-600">10 MINA</div>
              </div>
              <div className="bg-white p-3 rounded border-l-4 border-purple-500">
                <div className="font-bold text-purple-600">六等奖</div>
                <div>1个号码匹配</div>
                <div className="text-purple-600">5 MINA</div>
              </div>
            </div>
          </div>

          {/* 选号区域 */}
          <div className="bg-white p-6 rounded-lg border">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-xl font-bold">选择6个号码 (1-49):</h3>
              <div className="space-x-2">
                <button
                  onClick={randomSelect}
                  className="px-3 py-1 bg-gray-500 text-white rounded text-sm hover:bg-gray-600"
                >
                  随机选号
                </button>
                <button
                  onClick={clearSelection}
                  className="px-3 py-1 bg-red-500 text-white rounded text-sm hover:bg-red-600"
                >
                  清除
                </button>
              </div>
            </div>
            
            <div className="grid grid-cols-7 gap-2 mb-4">
              {Array.from({ length: 49 }, (_, i) => i + 1).map((num) => (
                <button
                  key={num}
                  onClick={() => selectNumber(num)}
                  disabled={loading}
                  className={`p-3 rounded-lg font-semibold transition-all ${
                    selectedNumbers.includes(num)
                      ? 'bg-blue-500 text-white transform scale-105 shadow-lg'
                      : 'bg-gray-200 hover:bg-gray-300 active:scale-95'
                  } ${loading ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  {num}
                </button>
              ))}
            </div>
            
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-gray-600">
                  已选择: {selectedNumbers.length}/6
                </p>
                {selectedNumbers.length > 0 && (
                  <p className="text-sm">
                    选中号码: {selectedNumbers.sort((a, b) => a - b).join(', ')}
                  </p>
                )}
              </div>
              
              <button
                onClick={buyTicket}
                disabled={loading || selectedNumbers.length !== 6}
                className={`px-6 py-3 rounded-lg font-semibold transition-all ${
                  loading || selectedNumbers.length !== 6
                    ? 'bg-gray-400 cursor-not-allowed'
                    : 'bg-blue-500 hover:bg-blue-600 text-white shadow-lg hover:shadow-xl'
                }`}
              >
                {loading ? '处理中...' : '购买彩票 (2 MINA)'}
              </button>
            </div>
          </div>

          {/* 管理员功能 */}
          {isAdmin && (
            <div className="bg-yellow-50 p-6 rounded-lg border border-yellow-200">
              <h3 className="text-xl font-bold mb-4">管理员功能</h3>
              <div className="flex gap-4 items-center">
                <button
                  onClick={drawLottery}
                  disabled={loading}
                  className={`px-4 py-2 rounded-lg font-semibold ${
                    loading 
                      ? 'bg-gray-400 cursor-not-allowed' 
                      : 'bg-yellow-500 hover:bg-yellow-600 text-white'
                  }`}
                >
                  {loading ? '处理中...' : '执行开奖'}
                </button>
                <div className="text-sm text-gray-600">
                  <p>团队奖励: {teamReward} MINA</p>
                  <p>上次开奖: {lastDrawTime || '未开奖'}</p>
                </div>
              </div>
            </div>
          )}

          {/* 错误/成功消息 */}
          {error && (
            <div className={`p-4 rounded-lg border ${
              error.includes('成功') || error.includes('连接成功')
                ? 'bg-green-100 text-green-800 border-green-200' 
                : 'bg-red-100 text-red-800 border-red-200'
            }`}>
              <div className="flex items-center">
                <span className="mr-2">
                  {error.includes('成功') || error.includes('连接成功') ? '✅' : '❌'}
                </span>
                {error}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
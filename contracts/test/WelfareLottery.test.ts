import { WelfareLottery, TicketStruct } from '../src/WelfareLottery.js';
import {
  // Field,
  Mina,
  PrivateKey,
  PublicKey,
  AccountUpdate,
  // UInt64,
} from 'o1js';

describe('WelfareLottery', () => {
  let deployerAccount: PublicKey,
      deployerKey: PrivateKey,
      userAccount: PublicKey,
      userKey: PrivateKey,
      zkAppAddress: PublicKey,
      zkAppPrivateKey: PrivateKey,
      zkApp: WelfareLottery;

  // 设置初始状态
  const initialPrizePool = 1_000_000_000_000_000n; // 1,000,000 MINA

  beforeAll(async () => {
    // 修复 #1: 使用 await 等待 LocalBlockchain 初始化，并禁用证明以加速测试
    const Local = await Mina.LocalBlockchain({ proofsEnabled: false });
    Mina.setActiveInstance(Local);

    // 设置账户
     // 设置账户 - 使用对象解构，这是 o1js 的标准做法
     deployerAccount = Local.testAccounts[0];
    deployerKey = Local.testAccounts[0].key;
    userAccount = Local.testAccounts[1];
    userKey = Local.testAccounts[1].key;

    // 创建 zkApp 实例
    zkAppPrivateKey = PrivateKey.random();
    zkAppAddress = zkAppPrivateKey.toPublicKey();
    zkApp = new WelfareLottery(zkAppAddress);
  });

  async function localDeploy() {
    const txn = await Mina.transaction(deployerAccount, async () => {
      AccountUpdate.fundNewAccount(deployerAccount);
      zkApp.deploy();
    });
    await txn.prove();
    await txn.sign([deployerKey, zkAppPrivateKey]).send();
  }

  it('generates and deploys lottery contract correctly', async () => {
    await WelfareLottery.compile();
    await localDeploy();
    
    const pool = zkApp.prizePool.get();
    // 修复 #2: 使用正确的初始奖金池金额进行断言
    expect(pool.toBigInt()).toBe(initialPrizePool);

    const admin = zkApp.admin.get();
    expect(admin).toEqual(deployerAccount);
  });

  it('allows a user to buy a ticket correctly', async () => {
    // 编译和部署（如果尚未完成）
    // 在真实的 jest 环境中，每个 'it' 都是独立的，但状态会保留。
    // 为确保清晰，我们可以在此重新部署或假设 beforeAll/localDeploy 已运行。
    
    const initialPool = zkApp.prizePool.get();
    const initialTicketCount = zkApp.ticketCount.get();
    expect(initialTicketCount.toBigInt()).toBe(0n);

    // 创建彩票
    const ticket = TicketStruct.create(
      userAccount,
      [1, 2, 3, 4, 5, 6],
      userKey
    );
    
    // 修复 #3: 交易由用户发起，并支付票价
    const txn = await Mina.transaction(userAccount, async () => {
      // 用户向合约支付票价
      AccountUpdate.fundNewAccount(userAccount); // 确保用户账户被创建
      const senderUpdate = AccountUpdate.create(userAccount);
      senderUpdate.send({ to: zkAppAddress, amount: WelfareLottery.TICKET_PRICE });
      
      // 调用购买方法
      await zkApp.buyTicket(ticket);
    });
    
    await txn.prove();
    // 交易由用户签名
    await txn.sign([userKey]).send();
    
    // 验证状态更新
    const finalTicketCount = zkApp.ticketCount.get();
    expect(finalTicketCount.toBigInt()).toBe(1n);

    const finalPool = zkApp.prizePool.get();
    const teamFee = WelfareLottery.TICKET_PRICE.div(20); // 5%
    const prizeAmount = WelfareLottery.TICKET_PRICE.sub(teamFee);
    const expectedPool = initialPool.add(prizeAmount);
    expect(finalPool.toBigInt()).toBe(expectedPool.toBigInt());
  });
});